import * as vscode from 'vscode';
import * as http from 'http';
import * as https from 'https';

async function queryLocalOllama(prompt: string): Promise<{ model: string; response: string }> {
    const config = vscode.workspace.getConfiguration('neuralforge');
    const ollamaUrl = (config.get<string>('ollamaUrl') || 'http://192.168.10.252:11434').replace(/\/+$/, '');
    const preferredModel = config.get<string>('ollamaModel') || 'moondream';

    const requestJson = (urlStr: string, method: string, body?: string): Promise<any> =>
        new Promise((resolve, reject) => {
            const parsed = new URL(urlStr);
            const lib = parsed.protocol === 'https:' ? https : http;
            const req = lib.request(
                {
                    hostname: parsed.hostname,
                    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                    path: parsed.pathname + parsed.search,
                    method,
                    headers: body
                        ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
                        : {},
                    timeout: 30000
                },
                res => {
                    let raw = '';
                    res.on('data', chunk => {
                        raw += chunk;
                    });
                    res.on('end', () => {
                        try {
                            resolve(JSON.parse(raw));
                        } catch {
                            reject(new Error(`Non-JSON response from Ollama (${res.statusCode}): ${raw.slice(0, 200)}`));
                        }
                    });
                }
            );
            req.on('error', reject);
            req.on('timeout', () => {
                req.destroy();
                reject(new Error(`Timeout connecting to Ollama at ${ollamaUrl}`));
            });
            if (body) {
                req.write(body);
            }
            req.end();
        });

    let activeModel = preferredModel;
    try {
        const tags = await requestJson(`${ollamaUrl}/api/tags`, 'GET');
        const models: string[] = Array.isArray(tags?.models) ? tags.models.map((m: any) => String(m.name || '')) : [];
        if (models.length > 0 && !models.some(m => m.startsWith(preferredModel))) {
            activeModel = models[0];
        }
    } catch {
        // Proceed with configured preferredModel
    }

    const systemPrompt =
        'You are the NeuralForge AI Offline MLOps Assistant running on an air-gapped GPU cluster. ' +
        'Give concise, actionable engineering advice on YOLO training, Eigen-CAM XAI heatmaps, ' +
        'data preprocessing, background negative samples, and config_train.yaml hyperparameters.';

    const payload = JSON.stringify({
        model: activeModel,
        prompt: `${systemPrompt}\n\nUser: ${prompt}\nAssistant:`,
        stream: false
    });
    const out = await requestJson(`${ollamaUrl}/api/generate`, 'POST', payload);
    return {
        model: activeModel,
        response: String(out?.response || '').trim() || `No response returned by Ollama (${activeModel}).`
    };
}

export function openChatAssistant(context: vscode.ExtensionContext) {
    const panel = vscode.window.createWebviewPanel(
        'neuralforgeOllamaChat',
        'NeuralForge AI Offline Assistant (Ollama)',
        vscode.ViewColumn.Two,
        { enableScripts: true }
    );

    const config = vscode.workspace.getConfiguration('neuralforge');
    const ollamaUrl = config.get<string>('ollamaUrl') || 'http://192.168.10.252:11434';

    panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>NeuralForge AI Offline Assistant</title>
    <style>
        body {
            font-family: 'Inter', -apple-system, sans-serif;
            padding: 0;
            margin: 0;
            background-color: var(--vscode-editor-background);
            color: var(--vscode-editor-foreground);
            display: flex;
            flex-direction: column;
            height: 100vh;
        }
        .topbar {
            padding: 10px 16px;
            border-bottom: 1px solid var(--vscode-widget-border);
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 12px;
        }
        .badge {
            background: rgba(6, 182, 212, 0.16);
            color: #22d3ee;
            padding: 2px 8px;
            border-radius: 10px;
            font-weight: 600;
        }
        .chat-container {
            flex: 1;
            padding: 20px;
            overflow-y: auto;
            display: flex;
            flex-direction: column;
        }
        .message {
            margin-bottom: 14px;
            padding: 10px 14px;
            border-radius: 8px;
            max-width: 85%;
            line-height: 1.45;
            white-space: pre-wrap;
        }
        .user { background: var(--vscode-button-background); color: var(--vscode-button-foreground); align-self: flex-end; }
        .assistant { background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border); align-self: flex-start; }
        .input-area {
            padding: 14px;
            border-top: 1px solid var(--vscode-widget-border);
            display: flex;
            gap: 10px;
        }
        input {
            flex: 1;
            padding: 10px;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
        }
        button {
            padding: 10px 18px;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-weight: 600;
        }
    </style>
</head>
<body>
    <div class="topbar">
        <strong>NeuralForge AI Offline Assistant</strong>
        <span class="badge">Air-Gapped Ollama • ${ollamaUrl}</span>
    </div>
    <div class="chat-container" id="chat">
        <div class="message assistant"><strong>NeuralForge AI (Ollama):</strong> Conectado al motor offline del clúster (${ollamaUrl}). Pregúntame sobre métricas de MLflow, mapas Eigen-CAM, muestras de background o ajustes para tu próximo <code>config_train.yaml</code>.</div>
    </div>
    <div class="input-area">
        <input type="text" id="userInput" placeholder="Ask about hyperparameters, Eigen-CAM, or MLflow metrics...">
        <button onclick="send()">Send</button>
    </div>
    <script>
        const vscode = acquireVsCodeApi();
        const chat = document.getElementById('chat');
        const input = document.getElementById('userInput');

        function escapeHtml(str) {
            return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        }

        function send() {
            const text = input.value.trim();
            if (!text) return;
            chat.innerHTML += '<div class="message user">' + escapeHtml(text) + '</div>';
            input.value = '';
            vscode.postMessage({ command: 'askLLM', text });
            chat.scrollTop = chat.scrollHeight;
        }

        input.addEventListener('keydown', e => {
            if (e.key === 'Enter') send();
        });

        window.addEventListener('message', event => {
            const message = event.data;
            if (message.command === 'reply') {
                chat.innerHTML += '<div class="message assistant"><strong>Ollama (' + escapeHtml(message.model || 'local') + '):</strong> ' + escapeHtml(message.text) + '</div>';
                chat.scrollTop = chat.scrollHeight;
            }
        });
    </script>
</body>
</html>`;

    panel.webview.onDidReceiveMessage(
        async message => {
            if (message.command === 'askLLM') {
                try {
                    const result = await queryLocalOllama(String(message.text || ''));
                    panel.webview.postMessage({ command: 'reply', model: result.model, text: result.response });
                } catch (err: any) {
                    panel.webview.postMessage({
                        command: 'reply',
                        model: 'offline-error',
                        text: `Unable to reach local Ollama (${ollamaUrl}): ${err?.message || err}`
                    });
                }
            }
        },
        undefined,
        context.subscriptions
    );
}
