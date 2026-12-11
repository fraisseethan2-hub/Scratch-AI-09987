
(function () {
    if (window.__scratchGeminiAssistantLoaded) return;
    window.__scratchGeminiAssistantLoaded = true;

    const KEY_NAME = 'scratch-gemini-api-key';
    const MODEL_NAME = 'scratch-gemini-model';
    const DEFAULT_MODEL = 'gemini-3.8-flash';

    const API_ROOT =
        'https://generativelanguage.googleapis.com/' +
        'v1beta/models/';

    const ACTION_TYPES = [
        'move',
        'turn_right',
        'turn_left',
        'say',
        'say_for_seconds',
        'wait',
        'go_to_xy',
        'change_x',
        'change_y'
    ];

    const COMMAND_TYPES = [
        'when_flag'
    ].concat(ACTION_TYPES, ['repeat']);

    const ACTION_SCHEMA = {
        type: 'object',
        additionalProperties: false,
        required: ['type'],
        properties: {
            type: {
                type: 'string',
                enum: ACTION_TYPES
            },
            steps: {type: 'number'},
            degrees: {type: 'number'},
            text: {type: 'string'},
            seconds: {type: 'number'},
            x: {type: 'number'},
            y: {type: 'number'},
            value: {type: 'number'}
        }
    };

    const RESPONSE_SCHEMA = {
        type: 'object',
        additionalProperties: false,
        required: ['script'],
        properties: {
            script: {
                type: 'array',


                items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['type'],
                    properties: {
                        type: {
                            type: 'string',
                            enum: COMMAND_TYPES
                        },
                        steps: {type: 'number'},
                        degrees: {type: 'number'},
                        text: {type: 'string'},
                        seconds: {type: 'number'},
                        x: {type: 'number'},
                        y: {type: 'number'},
                        value: {type: 'number'},
                        times: {
                            type: 'integer',


                        },
                        body: {
                            type: 'array',


                            items: ACTION_SCHEMA
                        }
                    }
                }
            }
        }
    };

    const SYSTEM_PROMPT = [
        'Tu convertis une demande en plan de blocs Scratch 3.',
        'Réponds uniquement avec le JSON conforme au schéma.',
        'Commence normalement par when_flag.',
        'Types autorisés : when_flag, move, turn_right,',
        'turn_left, say, say_for_seconds, wait, go_to_xy,',
        'change_x, change_y et repeat.',
        'Pour repeat, place les actions dans body et le nombre',
        'de répétitions dans times.',
        'N’invente aucun autre type de commande.'
    ].join(' ');

    const clampNumber = (value, fallback, min, max) => {
        const number = Number(value);

        if (!Number.isFinite(number)) {
            return fallback;
        }

        return Math.min(max, Math.max(min, number));
    };

    const uid = () => (
        `ai_${Date.now().toString(36)}_` +
        Math.random().toString(36).slice(2, 10)
    );

    const numberInput = value => [
        1,
        [4, String(value)]
    ];

    const integerInput = value => [
        1,
        [6, String(Math.round(value))]
    ];

    const textInput = value => [
        1,
        [10, String(value)]
    ];

    function normaliseAction (raw) {
        if (!raw || !ACTION_TYPES.includes(raw.type)) {
            return null;
        }

        switch (raw.type) {
        case 'move':
            return {
                type: raw.type,
                steps: clampNumber(
                    raw.steps,
                    10,
                    -10000,
                    10000
                )
            };

        case 'turn_right':
        case 'turn_left':
            return {
                type: raw.type,
                degrees: clampNumber(
                    raw.degrees,
                    15,
                    -3600,
                    3600
                )
            };

        case 'say':
            return {
                type: raw.type,
                text: String(
                    raw.text || 'Bonjour !'
                ).slice(0, 500)
            };

        case 'say_for_seconds':
            return {
                type: raw.type,
                text: String(
                    raw.text || 'Bonjour !'
                ).slice(0, 500),
                seconds: clampNumber(
                    raw.seconds,
                    2,
                    0,
                    3600
                )
            };

        case 'wait':
            return {
                type: raw.type,
                seconds: clampNumber(
                    raw.seconds,
                    1,
                    0,
                    3600
                )
            };

        case 'go_to_xy':
            return {
                type: raw.type,
                x: clampNumber(
                    raw.x,
                    0,
                    -10000,
                    10000
                ),
                y: clampNumber(
                    raw.y,
                    0,
                    -10000,
                    10000
                )
            };

        case 'change_x':
        case 'change_y':
            return {
                type: raw.type,
                value: clampNumber(
                    raw.value,
                    10,
                    -10000,
                    10000
                )
            };

        default:
            return null;
        }
    }

    function normalisePlan (raw) {
        const source = (
            raw &&
            Array.isArray(raw.script)
        ) ? raw.script : [];

        const script = [];

        source.slice(0, 40).forEach(command => {
            if (
                !command ||
                typeof command !== 'object'
            ) {
                return;
            }

            if (command.type === 'when_flag') {
                script.push({
                    type: 'when_flag'
                });

                return;
            }

            if (command.type === 'repeat') {
                const body = (
                    Array.isArray(command.body) ?
                        command.body :
                        []
                )
                    .slice(0, 20)
                    .map(normaliseAction)
                    .filter(Boolean);

                if (body.length) {
                    script.push({
                        type: 'repeat',
                        times: Math.round(
                            clampNumber(
                                command.times,
                                10,
                                1,
                                100
                            )
                        ),
                        body
                    });
                }

                return;
            }

            const action = normaliseAction(command);

            if (action) {
                script.push(action);
            }
        });

        if (
            !script.length ||
            script[0].type !== 'when_flag'
        ) {
            script.unshift({
                type: 'when_flag'
            });
        }

        return {script};
    }

    function compilePlan (rawPlan) {
        const plan = normalisePlan(rawPlan);
        const blocks = [];

        function createBlock (
            command,
            parent,
            topLevel,
            x,
            y
        ) {
            const id = uid();

            const block = {
                id,
                opcode: '',
                next: null,
                parent,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: Boolean(topLevel)
            };

            if (topLevel) {
                block.x = x;
                block.y = y;
            }

            switch (command.type) {
            case 'when_flag':
                block.opcode =
                    'event_whenflagclicked';
                break;

            case 'move':
                block.opcode =
                    'motion_movesteps';

                block.inputs.STEPS =
                    numberInput(command.steps);
                break;

            case 'turn_right':
                block.opcode =
                    'motion_turnright';

                block.inputs.DEGREES =
                    numberInput(command.degrees);
                break;

            case 'turn_left':
                block.opcode =
                    'motion_turnleft';

                block.inputs.DEGREES =
                    numberInput(command.degrees);
                break;

            case 'say':
                block.opcode =
                    'looks_say';

                block.inputs.MESSAGE =
                    textInput(command.text);
                break;

            case 'say_for_seconds':
                block.opcode =
                    'looks_sayforsecs';

                block.inputs.MESSAGE =
                    textInput(command.text);

                block.inputs.SECS =
                    numberInput(command.seconds);
                break;

            case 'wait':
                block.opcode =
                    'control_wait';

                block.inputs.DURATION =
                    numberInput(command.seconds);
                break;

            case 'go_to_xy':
                block.opcode =
                    'motion_gotoxy';

                block.inputs.X =
                    numberInput(command.x);

                block.inputs.Y =
                    numberInput(command.y);
                break;

            case 'change_x':
                block.opcode =
                    'motion_changexby';

                block.inputs.DX =
                    numberInput(command.value);
                break;

            case 'change_y':
                block.opcode =
                    'motion_changeyby';

                block.inputs.DY =
                    numberInput(command.value);
                break;

            case 'repeat':
                block.opcode =
                    'control_repeat';

                block.inputs.TIMES =
                    integerInput(command.times);
                break;

            default:
                throw new Error(
                    'Commande Scratch non prise ' +
                    `en charge : ${command.type}`
                );
            }

            blocks.push(block);

            return block;
        }

        function emitSequence (
            commands,
            parent,
            isRoot
        ) {
            let firstId = null;
            let previous = null;

            commands.forEach((command, index) => {
                const topLevel = Boolean(
                    isRoot &&
                    index === 0
                );

                const block = createBlock(
                    command,
                    previous ?
                        previous.id :
                        parent,
                    topLevel,
                    80,
                    80
                );

                if (!firstId) {
                    firstId = block.id;
                }

                if (previous) {
                    previous.next = block.id;
                }

                if (command.type === 'repeat') {
                    const bodyFirst = emitSequence(
                        command.body,
                        block.id,
                        false
                    );

                    if (bodyFirst) {
                        block.inputs.SUBSTACK = [
                            2,
                            bodyFirst
                        ];
                    }
                }

                previous = block;
            });

            return firstId;
        }

        emitSequence(
            plan.script,
            null,
            true
        );

        return blocks;
    }

    async function requestPlan (description) {
        const key =
            sessionStorage.getItem(KEY_NAME);

        const model =
            sessionStorage.getItem(MODEL_NAME) ||
            DEFAULT_MODEL;

        if (!key) {
            throw new Error(
                'Configure d’abord ta clé Gemini.'
            );
        }

        const response = await fetch(
            (
                API_ROOT +
                encodeURIComponent(model) +
                ':generateContent'
            ),
            {
                method: 'POST',
                headers: {
                    'Content-Type':
                        'application/json',
                    'x-goog-api-key': key
                },
                body: JSON.stringify({
                    systemInstruction: {
                        parts: [{
                            text: SYSTEM_PROMPT
                        }]
                    },
                    contents: [{
                        role: 'user',
                        parts: [{
                            text: description
                        }]
                    }],
                    generationConfig: {
                        temperature: 0.2,
                        responseMimeType:
                            'application/json',
                        
                    }
                })
            }
        );

        const data = await response
            .json()
            .catch(() => ({}));

        if (!response.ok) {
            const message = (
                data.error &&
                data.error.message
            ) ?
                data.error.message :
                `Erreur Gemini ${response.status}`;

            throw new Error(message);
        }

        const candidate =
            (data.candidates || [])[0] || {};

        const content =
            candidate.content || {};

        const parts =
            Array.isArray(content.parts) ?
                content.parts :
                [];

        const jsonText = parts
            .map(part => part.text || '')
            .join('');

        if (!jsonText) {
            throw new Error(
                'Gemini n’a renvoyé aucun plan.'
            );
        }

        const cleaned = jsonText.replace(
            /^```json\s*|\s*```$/g,
            ''
        );

        return normalisePlan(
            JSON.parse(cleaned)
        );
    }

    async function injectPlan (plan) {
        const vm = window.scratchVm;

        if (
            !vm ||
            !vm.editingTarget ||
            typeof vm.shareBlocksToTarget !==
                'function'
        ) {
            throw new Error(
                'Scratch VM n’est pas encore prête. ' +
                'Attends quelques secondes.'
            );
        }

        const blocks = compilePlan(plan);

        await vm.shareBlocksToTarget(
            blocks,
            vm.editingTarget.id
        );

        vm.refreshWorkspace();

        return blocks.length;
    }

    const panel =
        document.createElement('section');

    panel.id =
        'scratch-gemini-assistant';

    panel.innerHTML = `
        <div class="sga-title">
            Gemini → blocs Scratch
        </div>

        <textarea
            class="sga-prompt"
            rows="4"
            placeholder="Ex. Quand le drapeau vert est cliqué, avance de 10 pas, tourne de 15 degrés et dis Bonjour."
        ></textarea>

        <div class="sga-actions">
            <button
                type="button"
                data-action="configure"
            >
                Configurer Gemini
            </button>

            <button
                type="button"
                data-action="generate"
            >
                Générer les blocs
            </button>
        </div>

        <div
            class="sga-status"
            role="status"
        >
            Prêt.
        </div>
    `;

    const style =
        document.createElement('style');

    style.textContent = `
        #scratch-gemini-assistant {
            position: fixed;
            right: 18px;
            bottom: 18px;
            z-index: 100000;
            width: 360px;
            padding: 14px;
            border-radius: 14px;
            background: #fff;
            box-shadow:
                0 8px 30px rgba(0,0,0,.25);
            font: 14px Arial, sans-serif;
            color: #222;
        }

        #scratch-gemini-assistant
        .sga-title {
            font-weight: 700;
            margin-bottom: 9px;
            color: #4c3b8f;
        }

        #scratch-gemini-assistant
        textarea {
            box-sizing: border-box;
            width: 100%;
            resize: vertical;
            border: 1px solid #aaa;
            border-radius: 8px;
            padding: 9px;
        }

        #scratch-gemini-assistant
        .sga-actions {
            display: flex;
            gap: 8px;
            margin-top: 9px;
        }

        #scratch-gemini-assistant
        button {
            flex: 1;
            border: 0;
            border-radius: 8px;
            padding: 9px;
            cursor: pointer;
            background: #6750a4;
            color: #fff;
            font-weight: 700;
        }

        #scratch-gemini-assistant
        button[data-action="configure"] {
            background: #eee;
            color: #333;
        }

        #scratch-gemini-assistant
        button:disabled {
            opacity: .55;
            cursor: wait;
        }

        #scratch-gemini-assistant
        .sga-status {
            margin-top: 8px;
            min-height: 18px;
            font-size: 12px;
        }
    `;

    document.head.appendChild(style);
    document.body.appendChild(panel);

    const promptBox = panel.querySelector(
        '.sga-prompt'
    );

    const status = panel.querySelector(
        '.sga-status'
    );

    const generateButton = panel.querySelector(
        '[data-action="generate"]'
    );

    function configure () {
        const oldKey =
            sessionStorage.getItem(KEY_NAME) ||
            '';

        const message = oldKey ?
            (
                'Nouvelle clé Gemini ' +
                '(laisse vide pour conserver ' +
                'la clé actuelle) :'
            ) :
            (
                'Clé Gemini AI Studio ' +
                '(conservée uniquement dans ' +
                'cette session) :'
            );

        const key = window.prompt(
            message,
            ''
        );

        if (key === null) {
            return;
        }

        if (key.trim()) {
            sessionStorage.setItem(
                KEY_NAME,
                key.trim()
            );
        }

        if (!key.trim() && !oldKey) {
            status.textContent =
                'Aucune clé enregistrée.';

            return;
        }

        const oldModel =
            sessionStorage.getItem(MODEL_NAME) ||
            DEFAULT_MODEL;

        const model = window.prompt(
            'Modèle Gemini :',
            oldModel
        );

        sessionStorage.setItem(
            MODEL_NAME,
            (model || oldModel).trim()
        );

        status.textContent =
            'Gemini configuré pour cette session.';
    }

    panel
        .querySelector(
            '[data-action="configure"]'
        )
        .addEventListener(
            'click',
            configure
        );

    generateButton.addEventListener(
        'click',
        async () => {
            const description =
                promptBox.value.trim();

            if (!description) {
                status.textContent =
                    'Décris d’abord le programme ' +
                    'Scratch à créer.';

                return;
            }

            if (
                !sessionStorage.getItem(
                    KEY_NAME
                )
            ) {
                configure();
            }

            if (
                !sessionStorage.getItem(
                    KEY_NAME
                )
            ) {
                return;
            }

            generateButton.disabled = true;

            status.textContent =
                'Gemini prépare le script…';

            try {
                const plan =
                    await requestPlan(description);

                const count =
                    await injectPlan(plan);

                status.textContent =
                    `${count} bloc(s) ajouté(s) ` +
                    'au sprite sélectionné.';
            } catch (error) {
                console.error(error);

                status.textContent =
                    `Erreur : ${error.message}`;
            } finally {
                generateButton.disabled = false;
            }
        }
    );

    window.ScratchAIGemini = {
        compilePlan,
        injectPlan,
        requestPlan
    };
})();
