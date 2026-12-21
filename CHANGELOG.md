# Change Log

All notable changes to the "neuralforge" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [2.2.0] - 2026-12-21
### Added
- **NeuralForge Tower (`wTower`) Companion Integration (`src/towerManager.ts`):** Added shared `~/.neuralforge/tower.json` sync, Cloudflare CDN auto-installer/updater, detached background daemon lifecycle (`Start` / `Stop` / `Menu`), and Smart Dispatcher routing `POST /train` through `wtower` when active.

## [2.1.0] - 2026-12-17
### Added & Synchronized
- **Enterprise Word/PDF Report Suite Sync (`neuralforge.downloadExecutiveReport`):** Synchronized with `wyoloservice2_worker` 2-pass PDF engine (exact TOC, LoF/LoT, dynamic `Heading 1` StyleRef headers, widow/orphan & `tblHeader` guard), per-class Confusion Matrix breakdown, Eigen-CAM FP/FN diagnostics, multi-run MLflow comparison, annotated convergence/results/dual-CM charts, multi-hardware latency profiler, confidence distribution histogram, critical failure thumbnails, quantitative EDA remediation checklist, GPU compute cost estimator, offline ISO/IEC 18004 Version 4-L traceability QR code, and `pdf_integrity_report.json` verification.

## [2.0.0] - 2026-12-16
### Added & Upgraded
- **Executive Report & Next-Run Config Downloader (`neuralforge.downloadExecutiveReport`):** Downloads `extras/report/*` (`.pdf`, `.docx`, `.html`, and suggested `config_train.yaml`) directly from MLflow into `neuralforge_reports/` and opens the suggested configuration in the editor.
- **Air-Gapped Offline Ollama AI Assistant (`src/openCodeChat.ts`):** Replaced legacy OpenCode mock chat with real HTTP integration against local `ollama-svc` (`http://192.168.10.252:11434`, `/api/tags` + `/api/generate`).
- **Zero-Mock Real XAI Explorer (`src/xaiVisualizer.ts`):** Removed all placeholder values and added real MLflow artifact streaming (`extras/model_focus/`, `extras/xai/`, `xai_validation_results.json`, `adversarial_results.json`) with an interactive Eigen-CAM comparison slider (`clip-path`).
- **NeuralForge AI 3D Branding (`media/icono.png`):** Updated extension icon to the official NeuralForge AI v2 3D emblem and linked official portal `https://neuralforge.wisrovi.dev/`.

## [0.0.12] - 2026-12-09
### Fixed
- **Metrics Explorer Webview Crash (`src/metricsExplorer.ts`):** Implemented missing `renderFromData(data)` handler in the Webview script to prevent `ReferenceError` when live trial metrics arrive.
- **Real MLflow Weights Download (`src/extension.ts`):** Replaced dummy ASCII `.pt` placeholder export in `neuralforge.downloadModelWeights` with real `model_weights/best.pt` HTTP streaming from MLflow (`:23435`), removed NAS manager `192.168.10.252` from GPU worker selection, and fixed `diagnose` to read `res.diagnostic_summary`.
- **Dataset Validator & Cancellation (`src/datasetValidator.ts`, `src/clusterApiClient.ts`):** Aligned `train_images_count`, `val_images_count`, and `class_names` fields, prevented false `READY FOR DISTRIBUTED TRAINING` banners when validation fails, handled `Cancellation requested` status in `cancelStudy`, and parsed `res.queued` dictionary in `fetchTasks()`.
- **Service Ports & Docker Test Runner (`package.json`, `src/globalTools.ts`, `src/celeryDashboard.ts`, `run_tests.sh`, `coverage.sh`):** Updated default MLflow port to `23435`, Samba host to `192.168.10.252`, `sambaUser` to `wisrovi`, and updated Docker test runners to compile TypeScript and execute `pytest` validation cleanly.

## [0.0.11] - 2026-11-03
### Added
- **Fail-Fast Pre-Flight Training Rejection (Rechazo al Vuelo):**
  - Integrated `validateTrainingPreflight` and `handlePreflightRejection` into `trainingLauncher.ts`: validates training configurations *before* any cluster dispatch, queue selection, or resource allocation.
  - Automatically detects and rejects invalid configurations:
    - **Missing Dataset Path:** Rejects configs without `data:` or `dataset:` under `train:` or at root.
    - **Placeholder Detection:** Intercepts unconfigured placeholders (`<path_to_dataset>`, `TODO`, `YOUR_DATASET`).
    - **Extension Verification:** Rejects disallowed file types (`.txt`, `.csv`, `.png`, `.jpg`, `.pt`, `.py`) and ensures valid `.yaml`/`.yml` descriptors or directories.
    - **Local Path Validation:** Checks if local filesystem paths exist on disk and validates `train:` / `val:` splits inside descriptor files.
    - **Generic Remote Path Detection:** Prevents submission of bare `/datasets` or `/datasets/data.yaml` without project subpaths.
  - **Actionable Rejection UI:** Displays interactive modal explaining exact rejection reasons and provides one-click `📝 Jump to Problem in YAML` (navigating cursor directly to the offending line) and `🔍 Run Dataset Validator`.
  - **In-Editor Dataset CodeLens:** Added `$(database) Dataset: <filename> (Pre-flight Audit)` lens directly over `data:` lines in YAML files.
  - **Automated Docker Testing Suite:** Added unit test suite in `tests/test_preflight_validation.py` with 98% coverage run inside Docker.

## [0.0.10] - 2026-11-03
### Added
- **Interactive Dual YAML Generation Mode (Ultra-Lite vs Full/Standard):**
  - Prompted command `neuralforge.createYamlPrompt`: Prompts user via VS Code QuickPick to select between:
    - `⚡ Ultra-Lite (Minimal Smart Defaults)`: Clean, compact ~15-line production YAML omitting redundant search spaces and relying on intelligent manager/worker defaults.
    - `🔬 Full / Standard (Optuna Sweeper)`: Comprehensive YAML configuration with explicit multi-trial Optuna hyperparameter exploration space.
  - Interactive profile selectors added to both `Guided Training Studio` and `YAML Wizard`:
    - Visual profile chips (`⚡ Ultra-Lite` vs `🔬 Full / Standard`) to toggle between single-run / minimal defaults and deep sweeper exploration.
  - CodeLens integration on YAML documents automatically adjusts contextual prompts and execution handlers.
- **Improved Packaging Configuration:** Added `*.vsix` to `.vscodeignore` preventing redundant recursive archive inclusion.

## [0.0.9] - 2026-11-03
### Added
- **Interactive "Live YAML" (YAML Vivo) Workflow:**
  - Standardized the workflow so the Studio Launcher generates pure, clean YAML descriptors and opens them directly in the editor for instant review.
  - **Task CodeLens (`neuralforge.changeTaskStyle`):** In-editor interactive button over `task:` allowing one-click toggling between `detect`, `segment`, `classify`, `obb`, and `pose`, automatically re-synchronizing the target `fitness:` optimization metric.
  - **Celery Priority Queue CodeLens (`neuralforge.changePriority`):** In-editor toggle over `priority:` to seamlessly cycle between `low` (default), `medium`, and `high` priority queues.
  - **Fitness Metric CodeLens (`neuralforge.changeFitnessMetric`):** In-editor selector over `fitness:` to switch between official train_service2 evaluation objectives (`mAP50-95(B)`, `mAP50(M)`, `accuracy_top1`, etc.).
  - **Target Invoker IP CodeLens (`neuralforge.pickTargetWorkerNode`):** Direct selector over `debug:` to pick an online GPU invoker node from the live cluster.
  - **Clean & Standardized Search Space:** Generated `search_space:` with multi-capacity model alternatives (`n`, `s`, `m`), image sizes (`640`, `768`, `1024`), and log-uniform learning rate `lr0` (`1e-4` to `1e-2`).

### Changed
- Removed duplicate "Start Training on Cluster" button and `Destination Invoker IP` input from Studio Launcher UI.
- Stripped unnecessary parameters from the generated YAML descriptor (`batch`, `patience`, `single_cls`, `conf`, `iou`, `box`, `cos_lr`, `fliplr`, `flipud`).

## [0.0.8] - 2026-11-03
### Added
- **Multi-Generation Model Architecture Selection:** Studio Launcher now supports selecting model generations: **YOLO26**, **YOLO11**, **YOLOv10**, **YOLOv9**, **YOLOv8**, **RT-DETR**, or custom model checkpoints with dynamic capacity scaling (`Nano`, `Small`, `Medium`, `Large`, `X-Large`).
- **Fully Adjustable Training Hyperparameters:** Numerical and configurable inputs for epochs (with 5/50/100/300 presets), batch size (including auto-batch `-1`), image size (`640`/`1280`), optimizers (`auto`, `AdamW`, `SGD`, `RMSprop`), and initial learning rate (`lr0`).
- **In-Editor Target Worker Switching CodeLens (`neuralforge.pickTargetWorkerNode`):** Direct CodeLens on YAML headers, `debug: true`, and `target_worker:` lines that triggers an interactive QuickPick querying online GPU invoker nodes from the live cluster and dynamically rewrites the destination worker node in the YAML file.
- **YAML-Centric Review Workflow:** Made `Generate YAML & Open in Editor (Review & Launch)` the primary action in the Studio, allowing practitioners to inspect and tweak the descriptor before dispatching via in-editor CodeLens.

## [0.0.7] - 2026-11-03
### Added
- **Dynamic CV Task Type Selector:** Added support to choose between Object Detection (`detect`), Instance Segmentation (`segment`), Image Classification (`classify`), Oriented Bounding Boxes (`obb`), and Pose Estimation (`pose`), dynamically recomputing official model architecture names and suffixes (`yolo26n-seg.pt`, `yolo26n-cls.pt`, `yolo26n-obb.pt`, `yolo26n-pose.pt`).
- **Single Run vs. Optuna Sweeper Mode:** Integrated interactive mode selector in Studio Hub allowing users to choose between single-trial runs or multi-trial Optuna Sweepers with configurable trial counts, samplers (`tpe`, `cmaes`), and target metrics.
- **Persistent Connection & Samba CIFS Settings:** Added collapsible configuration panel in Studio Hub to store and remember Manager API endpoints and remote Samba CIFS storage credentials safely in VS Code preferences.
- **Dual Launcher Actions:** Added buttons for both `Generate YAML Specification` (opens side-by-side in editor) and `Start Training on Cluster Directly`.
- **Context-Aware In-Editor YAML CodeLens:** Dynamically detects NeuralForge YAMLs and displays interactive buttons directly in the code editor:
  - `▷ Launch Training on Cluster`
  - `▷ View Status & Curves [<study_id>]` *(when active)*
  - `▤ Tail Logs`
  - `🛑 Cancel Study`
  - `👁 Mini-EDA Preview`
  - `✓ Validate Dataset Splits`

## [0.0.6] - 2026-11-03
### Added
- **NeuralForge Studio Interface Redesign:** Complete UX overhaul transitioning the extension from a sysadmin-centric console into a human-centric, 3-step ML practitioner studio.
- **🚀 Training Hub (Quick Start):** Intuitive entry-point view featuring guided launcher, pre-flight dataset checks, and real-time cluster readiness indicators.
- **Guided Training Studio Launcher (`neuralforge.guidedLaunch`):** Single-screen visual Webview for launching YOLO26/v8 distributed training with presets for datasets (Colorball, Traffic Signs, COCO128), model sizes (Nano, Small, Medium), and training scales (5-epoch quick test vs. 100/300-epoch full runs).
- **📋 My Experiments & Runs View (`neuralforgeExperiments`):** Dedicated live experiment tracker displaying active and queued studies, with one-click shortcuts to live loss curves, log tailing, and instant graceful cancellation.
- **🏆 Models & Results Gallery (`neuralforgeGallery`):** Practitioner-centric model hub offering 1-click downloads of trained weights (`best.pt`) directly into the active workspace, XAI Eigen-CAM attention heatmap reviews, and executive reports.
- **One-Click Workspace Weights Download (`neuralforge.downloadModelWeights`):** Directly saves `models/<study_id>_best.pt` into the workspace root.
- **Global Studio View Refresh (`neuralforge.refreshAllViews`):** Synchronizes training hub, experiments, gallery, and cluster telemetry simultaneously.

### Changed
- Reorganized sidebar hierarchy: technical cluster infrastructure, TDP wattage, and socket diagnostics are now neatly collapsed under `⚙️ Cluster Infrastructure (Advanced)`.

## [0.0.5] - 2026-11-03
### Added
- **1-Click Training Submission:** Submit training YAMLs directly to the cluster from the editor (`neuralforge.submitTraining`, `neuralforge.launchTraining`) with automatic queue priority selection and `study_id` injection.
- **Real-Time Live Log Streamer:** Dedicated output channel and polling stream (`neuralforge.streamLogs`) showing real-time executor container stdout, progress bars, and completion detection.
- **Task & Study Cancellation:** Interactive abort and cancel control (`neuralforge.cancelStudy`) directly from the Tasks tree or command palette.
- **Physical GPU Telemetry & Hardware Gauges:** Real-time VRAM allocation, GPU core load %, temperature (°C), wattage/TDP, and CPU/RAM display per invoker node in the Cluster tree.
- **Interactive MLflow Metrics & Loss Curves Explorer:** Standalone responsive Webview (`neuralforge.viewMetricsCurves`) charting training/validation loss curves (`train/box_loss`, `val/box_loss`) and metric progressions (`mAP50`, `mAP50-95`, `precision`).
- **Dataset Pre-flight Health Check:** Automated directory and split validator (`neuralforge.validateDataset`) checking images, labels, class balances, and `data.yaml` compliance.
- **Broadcast Docker Pull Synchronization:** One-click cluster-wide command (`neuralforge.triggerBroadcastPull`) dispatching `force_docker_pull` to all active GPU invokers.
- **Node Diagnostics & Docker Prune:** Remote socket diagnosis and disk cleanup utilities (`neuralforge.diagnoseNode`, `neuralforge.pruneNodeDocker`).

## [0.0.4] - 2026-11-03
### Changed
- Rendered architecture flowchart into high-resolution Retina image (`media/architecture.png`) to ensure visual rendering in VS Code Marketplace and extension details tab.

## [0.0.3] - 2026-11-03
### Added
- **XAI Heatmaps & Explainability Explorer:** Interactive VSCode Webview panel to inspect post-training Eigen-CAM / Grad-CAM visual heatmaps, Deletion AUC scores, and adversarial robustness metrics.
- **Next-Gen YOLO26 & Sweeper v2 Support:** Wizard updated with YOLO26 family (`yolo26n/s/m/l`), multi-task targets (`obb`, `pose`), Optuna samplers (`tpe`, `cmaes`), and post-training toggles.
- **Live Cluster API Connectivity:** `ClusterTreeProvider` and `celeryDashboard` now query live Kubernetes / Control Server telemetry endpoints instead of mock data.
- **Node Recommender & Duration Estimator:** Integrated cluster admin endpoints to estimate training time and select optimal GPU compute nodes.
- **Selective MLflow Artifact Downloader:** Added capability to retrieve specific assets (`best.pt`, `LLM_Report.docx`, heatmaps, or LaTeX tables) without downloading large zip archives.
- **Updated NeuralForge JSON Schema:** Full IntelliSense and schema validation for YOLO26 and post-train attributes.

## [0.0.2] - 2026-08-10
### Added
- Advanced validation and hyperparameter options for YAML Wizard (Optuna Sweeper integration)
- JSON Schema for NeuralForge configurations (YAML IntelliSense)
- Local Invoker Live Logs streaming viewer
- Local E2E testing command for Invoker nodes
- Global MLflow EDA & OpenCode report integration viewer
- Global WPipe scaffolding integration
- YAML CodeLens support for direct training launch and EDA preview
- Celery Task Manager interactive dashboard (Mission Control)

## [0.0.1] - 2026-08-01
- Initial release
