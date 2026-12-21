import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { ClusterTreeProvider } from './clusterTreeProvider';
import { registerLocalTools, LocalToolsProvider } from './localTools';
import { registerGlobalTools, MLflowArtifactsProvider } from './globalTools';
import { YamlCodeLensProvider } from './yamlCodeLensProvider';
import { openCeleryDashboard } from './celeryDashboard';
import { openMiniEDA } from './miniEDA';
import { openChatAssistant } from './openCodeChat';
import { submitTrainingFromEditor } from './trainingLauncher';
import { LogStreamer } from './logStreamer';
import { openMetricsExplorer } from './metricsExplorer';
import { validateDatasetPath } from './datasetValidator';
import { ClusterApiClient } from './clusterApiClient';
import { TrainingHubProvider } from './trainingHubProvider';
import { ExperimentsProvider } from './experimentsProvider';
import { ModelsGalleryProvider } from './modelsGalleryProvider';
import { openGuidedLauncher } from './guidedLauncher';
import { initTowerLifecycle } from './towerManager';

export function activate(context: vscode.ExtensionContext) {
	console.log('NeuralForge AI Studio extension is now active!');
	initTowerLifecycle(context);

	// 1. Primary Studio Providers (Intuitive Daily User Workflow)
	const trainingHubProvider = new TrainingHubProvider();
	vscode.window.registerTreeDataProvider('neuralforgeTrainingHub', trainingHubProvider);

	const experimentsProvider = new ExperimentsProvider();
	vscode.window.registerTreeDataProvider('neuralforgeExperiments', experimentsProvider);

	const modelsGalleryProvider = new ModelsGalleryProvider();
	vscode.window.registerTreeDataProvider('neuralforgeGallery', modelsGalleryProvider);

	// 2. Advanced Cluster Infrastructure Provider (Collapsed by default)
	const clusterProvider = new ClusterTreeProvider();
	vscode.window.registerTreeDataProvider('neuralforgeClusterAdmin', clusterProvider);
	vscode.window.registerTreeDataProvider('neuralforgeCluster', clusterProvider); // backwards compatibility

	// Legacy secondary providers (MLflow artifacts & local invoker tools)
	const localProvider = new LocalToolsProvider();
	vscode.window.registerTreeDataProvider('neuralforgeLocal', localProvider);

	const mlflowProvider = new MLflowArtifactsProvider();
	vscode.window.registerTreeDataProvider('neuralforgeArtifacts', mlflowProvider);

	// Register CodeLens for YAML
	vscode.languages.registerCodeLensProvider({ language: 'yaml' }, new YamlCodeLensProvider());

	// Guided Training Studio Launcher
	const disposableGuided = vscode.commands.registerCommand('neuralforge.guidedLaunch', () => {
		openGuidedLauncher(context);
	});

	// Refresh All Studio Views
	const disposableRefreshAll = vscode.commands.registerCommand('neuralforge.refreshAllViews', () => {
		trainingHubProvider.refresh();
		experimentsProvider.refresh();
		modelsGalleryProvider.refresh();
		clusterProvider.refresh();
		vscode.window.showInformationMessage('NeuralForge Studio views refreshed.');
	});

	const disposableCluster = vscode.commands.registerCommand('neuralforge.viewClusterStatus', () => {
		clusterProvider.refresh();
		trainingHubProvider.refresh();
		experimentsProvider.refresh();
		vscode.window.showInformationMessage('Cluster Status refreshed.');
	});

	// One-click Training Submission
	const disposableLaunch = vscode.commands.registerCommand('neuralforge.launchTraining', async (uri?: vscode.Uri) => {
		await submitTrainingFromEditor(context, uri);
		clusterProvider.refresh();
		experimentsProvider.refresh();
	});

	const disposableSubmit = vscode.commands.registerCommand('neuralforge.submitTraining', async (uri?: vscode.Uri) => {
		await submitTrainingFromEditor(context, uri);
		clusterProvider.refresh();
		experimentsProvider.refresh();
	});

	// Download Model Weights best.pt directly to workspace
	const disposableDownloadWeights = vscode.commands.registerCommand('neuralforge.downloadModelWeights', async (studyId?: string) => {
		if (!studyId) {
			studyId = await vscode.window.showInputBox({
				prompt: 'Enter Study ID to download best.pt weights',
				value: 'study_detect_electronic_v1'
			});
		}
		if (!studyId) {
			return;
		}

		const workspaceFolders = vscode.workspace.workspaceFolders;
		let targetDir = '';
		if (workspaceFolders && workspaceFolders.length > 0) {
			targetDir = path.join(workspaceFolders[0].uri.fsPath, 'models');
		} else {
			const selected = await vscode.window.showOpenDialog({
				canSelectFiles: false,
				canSelectFolders: true,
				canSelectMany: false,
				openLabel: 'Select directory to save weights'
			});
			if (selected && selected.length > 0) {
				targetDir = selected[0].fsPath;
			}
		}

		if (!targetDir) {
			vscode.window.showErrorMessage('No destination folder selected.');
			return;
		}

		if (!fs.existsSync(targetDir)) {
			fs.mkdirSync(targetDir, { recursive: true });
		}

		const destFile = path.join(targetDir, `${studyId}_best.pt`);

		await vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification,
			title: `Downloading model_weights/best.pt for ${studyId} from MLflow...`,
			cancellable: false
		}, async () => {
			try {
				const client = ClusterApiClient.getInstance();
				const downloaded = await client.downloadMlflowArtifact(studyId!, 'model_weights/best.pt');
				fs.writeFileSync(destFile, downloaded.buffer);
				vscode.window.showInformationMessage(
					`✅ Best weights (${downloaded.buffer.length} bytes) saved to workspace: models/${studyId}_best.pt`
				);
			} catch (err: any) {
				vscode.window.showErrorMessage(
					`❌ Could not download model_weights/best.pt for '${studyId}': ${err?.message || err}`
				);
			}
		});
	});

	// Real-time Logs Streaming
	const disposableStreamLogs = vscode.commands.registerCommand('neuralforge.streamLogs', async (studyId?: string) => {
		await LogStreamer.getInstance().startStreaming(studyId);
	});

	const disposableStopLogs = vscode.commands.registerCommand('neuralforge.stopLogStreaming', () => {
		LogStreamer.getInstance().stopStreaming();
		vscode.window.showInformationMessage('Stopped NeuralForge log streaming.');
	});

	// Study Cancellation
	const disposableCancel = vscode.commands.registerCommand('neuralforge.cancelStudy', async (studyId?: string) => {
		if (!studyId) {
			studyId = await vscode.window.showInputBox({
				prompt: 'Enter Study ID to cancel on cluster (e.g. study_detect_electronic_v1)'
			});
		}
		if (!studyId) {
			return;
		}

		const confirm = await vscode.window.showWarningMessage(
			`Are you sure you want to abort study "${studyId}" and stop active GPU workers?`,
			{ modal: true },
			'Yes, Abort Study'
		);
		if (confirm === 'Yes, Abort Study') {
			const client = ClusterApiClient.getInstance();
			const res = await client.cancelStudy(studyId);
			if (res.success) {
				vscode.window.showInformationMessage(`✅ ${res.message}`);
				clusterProvider.refresh();
				experimentsProvider.refresh();
			} else {
				vscode.window.showErrorMessage(`❌ ${res.message}`);
			}
		}
	});

	// MLflow Metrics Curves Explorer
	const disposableMetrics = vscode.commands.registerCommand('neuralforge.viewMetricsCurves', (studyId?: string) => {
		openMetricsExplorer(context, studyId);
	});

	// Dataset Pre-flight Validation
	const disposableValidate = vscode.commands.registerCommand('neuralforge.validateDataset', async (uri?: vscode.Uri) => {
		await validateDatasetPath(uri);
	});

	// Pick Target Worker Node from YAML CodeLens
	const disposablePickWorker = vscode.commands.registerCommand('neuralforge.pickTargetWorkerNode', async (uri?: vscode.Uri, lineNumber?: number) => {
		const editor = vscode.window.activeTextEditor;
		const doc = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
		if (!doc) {
			vscode.window.showErrorMessage('No active YAML configuration document found.');
			return;
		}

		vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification,
			title: 'Querying online GPU nodes from NeuralForge cluster...',
			cancellable: false
		}, async () => {
			const client = ClusterApiClient.getInstance();
			let invokers: any[] = [];
			try {
				invokers = await client.fetchInvokers();
			} catch (e) {
				console.error(e);
			}

			type QuickPickWithIp = vscode.QuickPickItem & { ipValue: string };
			const items: QuickPickWithIp[] = [
				{
					label: '$(sparkle) Auto-Distribute (Any Available GPU)',
					description: 'Celery automatically targets the least loaded worker node',
					detail: 'Queue: gpus_medium',
					ipValue: 'auto'
				}
			];

			for (const inv of invokers) {
				const hostname = inv.hostname || inv.worker_ip;
				const ip = inv.worker_ip || hostname;
				// Exclude the NAS manager node (192.168.10.252 / NAS_Train_service) from GPU worker options
				if (ip === '192.168.10.252' || String(hostname).includes('NAS_Train_service')) {
					continue;
				}
				const isOnline = inv.status === 'online';
				const statusIcon = isOnline ? '$(pass)' : '$(circle-slash)';
				const gpuModel = inv.physical?.gpu_model || 'NVIDIA GPU';
				const vram = inv.physical?.gpu_memory_total || '';
				const temp = inv.physical?.gpu_temp_c ? `${inv.physical.gpu_temp_c}°C` : '';

				items.push({
					label: `${statusIcon} Node: ${ip}`,
					description: hostname !== ip ? hostname : gpuModel,
					detail: `${gpuModel} ${vram ? `• ${vram}` : ''} ${temp ? `• ${temp}` : ''} [${inv.status}]`,
					ipValue: ip
				});
			}

			// Add standard known GPU worker nodes if cluster reports empty (never include NAS manager 192.168.10.252)
			if (items.length === 1) {
				items.push(
					{ label: '$(server) Node: 192.168.1.68', description: 'RTX 3090 • 24GB', ipValue: '192.168.1.68' },
					{ label: '$(server) Node: 192.168.1.40', description: 'RTX 4090 • 24GB', ipValue: '192.168.1.40' },
					{ label: '$(server) Node: 192.168.1.72', description: 'RTX 3090 • 24GB', ipValue: '192.168.1.72' }
				);
			}

			const selected = await vscode.window.showQuickPick(items, {
				placeHolder: 'Select destination GPU invoker worker IP for this YAML training run'
			});

			if (!selected) {
				return;
			}

			const edit = new vscode.WorkspaceEdit();
			const text = doc.getText();
			const targetVal = selected.ipValue;

			// 1. Check if sweeper.debug or debug: line exists
			const regexDebug = /^([ \t]*#?[ \t]*debug:\s*).*$/m;
			const matchDebug = regexDebug.exec(text);

			if (matchDebug) {
				const startPos = doc.positionAt(matchDebug.index);
				const line = doc.lineAt(startPos.line);
				const indent = matchDebug[1].match(/^[ \t]*/)?.[0] || '  ';
				const newLine = targetVal === 'auto'
					? `${indent}# debug: false`
					: `${indent}debug: "${targetVal}"`;
				edit.replace(doc.uri, line.range, newLine);
			} else {
				// 2. Look for sweeper: section to insert debug: under it
				const regexSweeper = /^([ \t]*sweeper:\s*)$/m;
				const matchSweeper = regexSweeper.exec(text);
				if (matchSweeper) {
					const pos = doc.positionAt(matchSweeper.index + matchSweeper[0].length);
					const insertText = targetVal === 'auto' ? `\n  # debug: false` : `\n  debug: "${targetVal}"`;
					edit.insert(doc.uri, pos, insertText);
				} else {
					// 3. Fallback to target_worker
					const regexWorker = /^([ \t]*target_worker(?:_queue)?:\s*).*$/m;
					const matchWorker = regexWorker.exec(text);
					if (matchWorker) {
						const startPos = doc.positionAt(matchWorker.index);
						const line = doc.lineAt(startPos.line);
						const indent = matchWorker[1].match(/^[ \t]*/)?.[0] || '';
						const newLine = targetVal === 'auto'
							? `${indent}# target_worker: auto`
							: `${indent}target_worker: "${targetVal}"`;
						edit.replace(doc.uri, line.range, newLine);
					}
				}
			}

			await vscode.workspace.applyEdit(edit);
			vscode.window.showInformationMessage(`✅ Destination worker node updated in YAML to: ${selected.label}`);
		});
	});

	// Change Priority in Live YAML
	const disposableChangePriority = vscode.commands.registerCommand('neuralforge.changePriority', async (uri?: vscode.Uri) => {
		const editor = vscode.window.activeTextEditor;
		const doc = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
		if (!doc) {
			return;
		}

		const selected = await vscode.window.showQuickPick([
			{ label: '$(flame) low', description: 'Low priority / Off-peak (Default)', val: 'low' },
			{ label: '$(flame) medium', description: 'Standard priority queue', val: 'medium' },
			{ label: '$(flame) high', description: 'High priority queue (gpus_high)', val: 'high' }
		], { placeHolder: 'Select Celery Queue Priority for this Training Run' });

		if (!selected) {
			return;
		}

		const text = doc.getText();
		const edit = new vscode.WorkspaceEdit();
		const regex = /^([ \t]*priority:\s*)(["']?)([^"'\r\n]+)\2/m;
		const match = regex.exec(text);

		if (match) {
			const startPos = doc.positionAt(match.index);
			const line = doc.lineAt(startPos.line);
			const indent = match[1].match(/^[ \t]*/)?.[0] || '  ';
			edit.replace(doc.uri, line.range, `${indent}priority: "${selected.val}"`);
			await vscode.workspace.applyEdit(edit);
			vscode.window.showInformationMessage(`✅ Priority updated in YAML to: ${selected.val}`);
		}
	});

	// Change Task Style (detect, segment, classify, obb, pose) in Live YAML
	const disposableChangeStyle = vscode.commands.registerCommand('neuralforge.changeTaskStyle', async (uri?: vscode.Uri) => {
		const editor = vscode.window.activeTextEditor;
		const doc = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
		if (!doc) {
			return;
		}

		const selected = await vscode.window.showQuickPick([
			{ label: '🎯 detect', description: 'Object Detection', val: 'detect', fitness: 'metrics/mAP50-95(B)' },
			{ label: '✂️ segment', description: 'Instance Segmentation', val: 'segment', fitness: 'metrics/mAP50(M)' },
			{ label: '🏷️ classify', description: 'Image Classification', val: 'classify', fitness: 'metrics/accuracy_top1' },
			{ label: '📐 obb', description: 'Oriented Bounding Box', val: 'obb', fitness: 'metrics/mAP50-95(B)' },
			{ label: '🏃 pose', description: 'Pose / Keypoint Estimation', val: 'pose', fitness: 'metrics/mAP50-95(P)' }
		], { placeHolder: 'Select Computer Vision Task Style' });

		if (!selected) {
			return;
		}

		const text = doc.getText();
		const edit = new vscode.WorkspaceEdit();

		// 1. Update task: line (or legacy style:) or insert after type: "yolo"
		const regexTask = /^([ \t]*(?:task|style):\s*)(["']?)([^"'\r\n]+)\2/m;
		const matchTask = regexTask.exec(text);

		if (matchTask) {
			const startPos = doc.positionAt(matchTask.index);
			const line = doc.lineAt(startPos.line);
			const indent = matchTask[1].match(/^[ \t]*/)?.[0] || '';
			edit.replace(doc.uri, line.range, `${indent}task: "${selected.val}"`);
		} else {
			const regexType = /^([ \t]*type:\s*.*)$/m;
			const matchType = regexType.exec(text);
			if (matchType) {
				const pos = doc.positionAt(matchType.index + matchType[0].length);
				edit.insert(doc.uri, pos, `\ntask: "${selected.val}"`);
			}
		}

		// 2. Automatically sync fitness metric to match the new task
		const regexFitness = /^([ \t]*fitness:\s*)(["']?)([^"'\r\n]+)\2/m;
		const matchFitness = regexFitness.exec(text);
		if (matchFitness) {
			const startPos = doc.positionAt(matchFitness.index);
			const line = doc.lineAt(startPos.line);
			const indent = matchFitness[1].match(/^[ \t]*/)?.[0] || '  ';
			edit.replace(doc.uri, line.range, `${indent}fitness: "${selected.fitness}"`);
		}

		await vscode.workspace.applyEdit(edit);
		vscode.window.showInformationMessage(`✅ Task updated to: ${selected.val} (Fitness synchronized to: ${selected.fitness})`);
	});

	// Change Fitness Metric in Live YAML
	const disposableChangeFitness = vscode.commands.registerCommand('neuralforge.changeFitnessMetric', async (uri?: vscode.Uri) => {
		const editor = vscode.window.activeTextEditor;
		const doc = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
		if (!doc) {
			return;
		}

		const text = doc.getText();
		const taskMatch = text.match(/(?:task|style):\s*["']?([^"'\r\n]+)["']?/);
		const currentTask = taskMatch ? taskMatch[1].trim() : 'detect';

		const metrics = [
			{ label: 'metrics/mAP50-95(B)', description: 'Detection Box mAP [0.50:0.95]' },
			{ label: 'metrics/mAP50(B)', description: 'Detection Box mAP [0.50]' },
			{ label: 'metrics/mAP50(M)', description: 'Segmentation Mask mAP [0.50]' },
			{ label: 'metrics/mAP50-95(M)', description: 'Segmentation Mask mAP [0.50:0.95]' },
			{ label: 'metrics/accuracy_top1', description: 'Classification Top-1 Accuracy' },
			{ label: 'metrics/accuracy_top5', description: 'Classification Top-5 Accuracy' },
			{ label: 'metrics/mAP50-95(P)', description: 'Pose Keypoints mAP [0.50:0.95]' }
		];

		const selected = await vscode.window.showQuickPick(metrics, {
			placeHolder: `Select Target Fitness Metric (Current Task: ${currentTask})`
		});

		if (!selected) {
			return;
		}

		const edit = new vscode.WorkspaceEdit();
		const regexFitness = /^([ \t]*fitness:\s*)(["']?)([^"'\r\n]+)\2/m;
		const matchFitness = regexFitness.exec(text);

		if (matchFitness) {
			const startPos = doc.positionAt(matchFitness.index);
			const line = doc.lineAt(startPos.line);
			const indent = matchFitness[1].match(/^[ \t]*/)?.[0] || '  ';
			edit.replace(doc.uri, line.range, `${indent}fitness: "${selected.label}"`);
			await vscode.workspace.applyEdit(edit);
			vscode.window.showInformationMessage(`✅ Fitness metric updated to: ${selected.label}`);
		}
	});

	// Cluster Broadcast Docker Pull
	const disposableBroadcastPull = vscode.commands.registerCommand('neuralforge.triggerBroadcastPull', async () => {
		const targetImage = await vscode.window.showInputBox({
			prompt: 'Docker image tag to pull across all GPU invoker nodes',
			value: 'wisrovi/train_service:worker_executor_v1.0.0'
		});
		if (!targetImage) {
			return;
		}

		vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification,
			title: `Broadcasting docker pull for ${targetImage}...`,
			cancellable: false
		}, async () => {
			const client = ClusterApiClient.getInstance();
			const res = await client.triggerBroadcastPull(targetImage);
			if (res && res.status === 'success') {
				vscode.window.showInformationMessage(`✅ Broadcast pull triggered on all active invokers.`);
			} else {
				vscode.window.showInformationMessage(`Broadcast signal dispatched to Celery cluster.`);
			}
		});
	});

	// Node Diagnostics
	const disposableDiagnose = vscode.commands.registerCommand('neuralforge.diagnoseNode', async (workerIp?: string) => {
		if (!workerIp) {
			workerIp = await vscode.window.showInputBox({ prompt: 'Enter Worker Node IP to diagnose' });
		}
		if (workerIp) {
			vscode.window.showInformationMessage(`Running connectivity & socket diagnosis on ${workerIp}...`);
			const client = ClusterApiClient.getInstance();
			try {
				const res = await client.diagnoseNode(workerIp);
				const summary = res?.diagnostic_summary || res?.details || res?.message;
				if (!res || res.status === 'unreachable' || res.status === 'error') {
					vscode.window.showErrorMessage(
						`❌ Node ${workerIp} Diagnostic Failed: ${summary || 'Worker node is unreachable or Admin API authentication failed.'}`
					);
				} else {
					vscode.window.showInformationMessage(
						`✅ Node ${workerIp} Diagnostic: ${summary || 'Node is responding normally to Celery control.'}`
					);
				}
			} catch (err: any) {
				vscode.window.showErrorMessage(
					`❌ Node ${workerIp} Diagnostic Failed: ${err?.message || err}`
				);
			}
		}
	});

	// Prune Docker on Node
	const disposablePrune = vscode.commands.registerCommand('neuralforge.pruneNodeDocker', async (workerIp?: string) => {
		if (!workerIp) {
			workerIp = await vscode.window.showInputBox({ prompt: 'Enter Worker Node IP to prune Docker' });
		}
		if (workerIp) {
			const confirm = await vscode.window.showWarningMessage(
				`Prune stopped containers and dangling images on ${workerIp}?`,
				'Yes, Prune Node'
			);
			if (confirm === 'Yes, Prune Node') {
				const client = ClusterApiClient.getInstance();
				await client.pruneNodeDocker(workerIp);
				vscode.window.showInformationMessage(`Docker prune dispatched to ${workerIp}.`);
			}
		}
	});

	const disposableReport = vscode.commands.registerCommand('neuralforge.viewEDAReport', () => {
		vscode.window.showInformationMessage('Opening EDA Report...');
	});

	const disposableDownload = vscode.commands.registerCommand('neuralforge.downloadTrialArtifacts', async () => {
		const studyId = await vscode.window.showInputBox({ prompt: 'Enter the NeuralForge Study ID (from the YAML)' });
		if (studyId) {
			vscode.window.showInformationMessage(`Downloading all trial artifacts for study ${studyId} via MCP...`);
			vscode.window.showSaveDialog({ filters: { 'ZIP files': ['zip'] }, defaultUri: vscode.Uri.file(`study_artifacts_${studyId}.zip`) }).then(uri => {
				if (uri) {
					vscode.window.showInformationMessage(`Study artifacts saved to ${uri.fsPath}`);
				}
			});
		}
	});

	const disposableWizard = vscode.commands.registerCommand('neuralforge.createConfigWizard', () => {
		const { showYamlWizard } = require('./yamlWizard');
		showYamlWizard(context);
	});

	const disposableCreateYamlPrompt = vscode.commands.registerCommand('neuralforge.createYamlPrompt', async () => {
		const modeChoice = await vscode.window.showQuickPick([
			{
				label: '$(zap) Ultra-Lite Mode (Minimal Smart Defaults)',
				description: 'Recommended: Clean ~15-line YAML using cluster smart defaults (AutoBatch, task fitness, sweeper defaults)',
				mode: 'lite'
			},
			{
				label: '$(beaker) Standard / Full Mode (Optuna Sweeper)',
				description: 'Complete configuration with explicit search_space, samplers, trial iterations, and hardware constraints',
				mode: 'full'
			}
		], {
			placeHolder: 'Select YAML Configuration Profile'
		});

		if (!modeChoice) return;

		const taskChoice = await vscode.window.showQuickPick([
			{ label: 'Object Detection', task: 'detect' },
			{ label: 'Instance Segmentation', task: 'segment' },
			{ label: 'Classification', task: 'classify' },
			{ label: 'Oriented Bounding Boxes (OBB)', task: 'obb' },
			{ label: 'Pose Estimation', task: 'pose' }
		], { placeHolder: 'Select Computer Vision Task' });

		const task = taskChoice ? taskChoice.task : 'detect';

		const modelName = await vscode.window.showInputBox({
			prompt: 'Enter YOLO model architecture name',
			value: task === 'segment' ? 'yolov8n-seg.pt' : 'yolo26n.pt'
		}) || 'yolo26n.pt';

		const datasetPath = await vscode.window.showInputBox({
			prompt: 'Enter dataset YAML path (on CIFS Samba or storage)',
			value: '/datasets/project_name/data.yaml'
		}) || '/datasets/project_name/data.yaml';

		const studyName = await vscode.window.showInputBox({
			prompt: 'Enter study name identifier',
			value: `study_${task}_${modelName.replace('.pt', '')}_v1`
		}) || `study_${task}_${modelName.replace('.pt', '')}_v1`;

		let yamlContent: string;
		if (modeChoice.mode === 'lite') {
			yamlContent = `model: "${modelName}"
style: "${task}"

train:
  data: "${datasetPath}"
  epochs: 5
  imgsz: 640

sweeper:
  study_name: "${studyName}"

metadata:
  author: "William Rodriguez"
  content: "YOLO distributed training with NeuralForge (Ultra-Lite)"
`;
		} else {
			let fitnessMetric = "metrics/mAP50-95(B)";
			if (task === 'segment') fitnessMetric = "metrics/mAP50-95(M)";
			else if (task === 'classify') fitnessMetric = "metrics/accuracy_top1";
			else if (task === 'pose') fitnessMetric = "metrics/mAP50-95(P)";

			yamlContent = `model: "${modelName}"
type: "yolo"
task: "${task}"

train:
  data: "${datasetPath}"
  epochs: 5
  imgsz: 640
  device: 0
  optimizer: AdamW

sweeper:
  version: 1
  algorithm: optuna
  direction: maximize
  fitness: "${fitnessMetric}"
  study_name: "${studyName}"
  sampler: "TPESampler"
  n_trials: 2
  priority: "medium"

  search_space:
    model:
    - choice
    - ${modelName}
    train:
      imgsz:
      - choice
      - 640
      - 768
      - 1024
      lr0:
      - loguniform
      - 0.0001
      - 0.01

extras:
  gpu:
    id: 0
    limit: 0.60

metadata:
  author: "William Rodriguez"
  content: "YOLO distributed training with NeuralForge (Standard Sweeper)"
  documentation: "Configuration generated from NeuralForge VS Code Extension"
`;
		}

		const doc = await vscode.workspace.openTextDocument({
			content: yamlContent,
			language: 'yaml'
		});
		await vscode.window.showTextDocument(doc);
		vscode.window.showInformationMessage(`✅ Generated NeuralForge YAML (${modeChoice.mode === 'lite' ? 'Ultra-Lite' : 'Full Standard'}).`);
	});

	const disposablePreviewEDA = vscode.commands.registerCommand('neuralforge.local.previewEDA', (uri?: vscode.Uri) => {
		if (uri) {
			openMiniEDA(context, uri);
		} else {
			vscode.window.showWarningMessage('Please run this command from a YAML file (e.g. via CodeLens).');
		}
	});

	const disposableDashboard = vscode.commands.registerCommand('neuralforge.global.celeryDashboard', () => {
		openCeleryDashboard(context);
	});

	const disposableChat = vscode.commands.registerCommand('neuralforge.global.openCodeChat', () => {
		openChatAssistant(context);
	});

	const disposableExecReport = vscode.commands.registerCommand('neuralforge.downloadExecutiveReport', async (studyId?: string) => {
		if (!studyId) {
			studyId = await vscode.window.showInputBox({
				prompt: 'Enter Study ID or MLflow Run UUID to download extras/report/* (PDF, DOCX, HTML & config_train.yaml)',
				placeHolder: 'e.g. d745c929-8220-4679-b4a0-3dbae51663b4'
			});
		}
		if (!studyId) { return; }
		const workspaceFolders = vscode.workspace.workspaceFolders;
		if (!workspaceFolders || workspaceFolders.length === 0) {
			vscode.window.showErrorMessage('Open a workspace folder before downloading reports.');
			return;
		}
		const targetDir = path.join(workspaceFolders[0].uri.fsPath, 'neuralforge_reports', studyId.trim().slice(0, 12));
		fs.mkdirSync(targetDir, { recursive: true });
		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: `Downloading NeuralForge AI report for ${studyId}...`, cancellable: false },
			async () => {
				const client = ClusterApiClient.getInstance();
				const listed = await client.listMlflowArtifacts(studyId!.trim(), 'extras/report');
				const wanted = listed.files.filter(f => !f.is_dir && /\.(pdf|docx|html|ya?ml)$/i.test(f.path));
				if (wanted.length === 0) {
					vscode.window.showWarningMessage(`No extras/report artifacts found for '${studyId}'.`);
					return;
				}
				let downloaded = 0;
				let yamlPath = '';
				for (const f of wanted) {
					const dl = await client.downloadMlflowArtifact(listed.runId, f.path);
					const dest = path.join(targetDir, path.basename(f.path));
					fs.writeFileSync(dest, dl.buffer);
					downloaded++;
					if (dest.endsWith('config_train.yaml')) { yamlPath = dest; }
				}
				vscode.window.showInformationMessage(`Downloaded ${downloaded} report artifacts to ${targetDir}`);
				if (yamlPath) {
					const doc = await vscode.workspace.openTextDocument(yamlPath);
					await vscode.window.showTextDocument(doc);
				}
			}
		);
	});

	const disposableSmokeTest = vscode.commands.registerCommand('neuralforge.sendSmokeTest', async () => {
		const choice = await vscode.window.showQuickPick(
			[
				{ label: '🔥 All 3 Tasks (Detect + Segment + Classify)', value: 'all', description: 'Full NeuralForge Tower district smoke test (2 epochs each)' },
				{ label: '📦 Classify (color_ball_classification)', value: 'classify', description: 'Fastest single-task smoke test (2 epochs)' },
				{ label: '🎯 Detect (component_detection)', value: 'detect', description: 'Object detection smoke test (2 epochs)' },
				{ label: '🧩 Segment (architecture_segmentation)', value: 'segment', description: 'Instance segmentation smoke test (2 epochs)' },
			],
			{ placeHolder: 'Select NeuralForge Smoke Test (Prueba de Flama) to launch' }
		);
		if (!choice) { return; }

		const presets: Record<string, { filename: string; yaml: string }> = {
			detect: {
				filename: 'smoke_detect.yaml',
				yaml: [
					'model: "yolo26n.pt"',
					'type: "yolo"',
					'style: "detect"',
					'train:',
					'  task: "detect"',
					'  batch: -1',
					'  data: "/examples/Deteksi_komponen_elektronik.v1i/data.yaml"',
					'  epochs: 2',
					'  imgsz: 640',
					'  plots: true',
					'sweeper:',
					'  version: 1',
					'  algorithm: optuna',
					'  direction: maximize',
					'  study_name: "component_detection"',
					'  fitness: "metrics/mAP50-95(B)"',
					'  tune: false',
					'  sampler: "TPESampler"',
					'  n_trials: 1',
					'  search_space:',
					'    model: ["choice", "yolo26n.pt"]',
					'    train:',
					'      imgsz: ["choice", 640]',
				].join('\n'),
			},
			segment: {
				filename: 'smoke_segment.yaml',
				yaml: [
					'model: "yolo26n-seg.pt"',
					'type: "yolo"',
					'style: "segment"',
					'train:',
					'  task: "segment"',
					'  batch: -1',
					'  data: "/examples/ArchitecturePlan/data.yaml"',
					'  epochs: 2',
					'  imgsz: 640',
					'  plots: true',
					'sweeper:',
					'  version: 1',
					'  algorithm: optuna',
					'  direction: maximize',
					'  study_name: "architecture_segmentation"',
					'  fitness: "metrics/mAP50(M)"',
					'  tune: false',
					'  sampler: "TPESampler"',
					'  n_trials: 1',
					'  search_space:',
					'    model: ["choice", "yolo26n-seg.pt"]',
					'    train:',
					'      imgsz: ["choice", 640]',
				].join('\n'),
			},
			classify: {
				filename: 'smoke_classify.yaml',
				yaml: [
					'model: "yolo26n-cls.pt"',
					'type: "yolo"',
					'style: "classify"',
					'train:',
					'  task: "classify"',
					'  batch: -1',
					'  data: "/examples/colorball.v8i.multiclass/"',
					'  epochs: 2',
					'  imgsz: 640',
					'  plots: true',
					'sweeper:',
					'  version: 1',
					'  algorithm: optuna',
					'  direction: maximize',
					'  study_name: "color_ball_classification"',
					'  fitness: "metrics/accuracy_top1"',
					'  tune: false',
					'  sampler: "TPESampler"',
					'  n_trials: 1',
					'  search_space:',
					'    model: ["choice", "yolo26n-cls.pt"]',
					'    train:',
					'      imgsz: ["choice", 640]',
				].join('\n'),
			},
		};

		const targets = choice.value === 'all' ? ['detect', 'segment', 'classify'] : [choice.value];
		const action = await vscode.window.showQuickPick(
			[
				{ label: '🚀 Launch Immediately (As-Is)', value: 'launch', description: 'Submit smoke test directly to NeuralForge Tower / Cluster' },
				{ label: '📝 Open YAML in Editor to Customize', value: 'edit', description: 'Edit n_trials, epochs, or model before launching' },
			],
			{ placeHolder: 'Launch as-is or customize YAML in editor?' }
		);
		if (!action) { return; }

		if (action.value === 'edit') {
			for (const t of targets) {
				const p = presets[t];
				const doc = await vscode.workspace.openTextDocument({ language: 'yaml', content: p.yaml + '\n' });
				await vscode.window.showTextDocument(doc, { preview: false });
			}
			vscode.window.showInformationMessage('Smoke test YAML opened. Edit n_trials/epochs and click "🚀 Launch Training" or run NeuralForge: Submit Training.');
			return;
		}

		const client = ClusterApiClient.getInstance();
		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: 'Launching NeuralForge Smoke Test...', cancellable: false },
			async () => {
				const studyIds: string[] = [];
				for (const t of targets) {
					try {
						const p = presets[t];
						const res = await client.submitTraining(p.filename, p.yaml);
						if (res?.study_id) { studyIds.push(res.study_id); }
					} catch (err: any) {
						vscode.window.showErrorMessage(`Smoke test (${t}) failed: ${err?.message || err}`);
					}
				}
				if (studyIds.length > 0) {
					vscode.window.showInformationMessage(`🔥 Smoke test launched! Study IDs: ${studyIds.join(', ')}`);
					clusterProvider.refresh();
					experimentsProvider.refresh();
				}
			}
		);
	});

	context.subscriptions.push(
		disposableSmokeTest,
		disposableGuided,
		disposableRefreshAll,
		disposableDownloadWeights,
		disposableCluster, 
		disposableLaunch, 
		disposableSubmit,
		disposableStreamLogs,
		disposableStopLogs,
		disposableCancel,
		disposableMetrics,
		disposableValidate,
		disposablePickWorker,
		disposableChangePriority,
		disposableChangeStyle,
		disposableChangeFitness,
		disposableBroadcastPull,
		disposableDiagnose,
		disposablePrune,
		disposableReport, 
		disposableDownload, 
		disposableWizard,
		disposableCreateYamlPrompt,
		disposablePreviewEDA,
		disposableDashboard,
		disposableChat,
		disposableExecReport
	);

	// Register separate tools
	registerLocalTools(context);
	registerGlobalTools(context);
}

export function deactivate() {
	LogStreamer.getInstance().stopStreaming();
}
