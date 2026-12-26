# Spec Delta: composer-diff-review

## ADDED Requirements

### Requirement: Two-Tier Composer Change Summary Bar
The main conversation composer SHALL wrap the input card in a `6px`-inset outer container (`max-width: 724px`) and display a contextual summary bar directly above the input card whenever the mounted Git workspace has uncommitted changes or a non-Git session has delivered files.

#### Scenario: Mounted Git repository has uncommitted changes
- **WHEN** the active session has a mounted Git repository with one or more staged, unstaged, conflicted, or untracked files
- **THEN** the outer composer frame renders a top bar showing `工作区 · N 个文件`, total `+additions` in green, total `−deletions` in red, a toggle action (`查看变更` / `收起变更`), and a dismiss (`×`) button

#### Scenario: Non-Git or unmounted session has delivered files
- **WHEN** the active session has no uncommitted Git workspace summary and has one or more `present_files` deliverables
- **THEN** the outer composer frame renders a top bar showing `已交付 · N 个文件`, an optional `快速预览` button when a deliverable is previewable (`html`/`svg`/`mermaid`/`md`), a toggle action (`查看交付` / `收起交付`), and a dismiss (`×`) button

#### Scenario: Dismissing and re-appearing summary bar
- **WHEN** the user clicks the dismiss (`×`) button on the summary bar
- **THEN** the bar hides for the current change snapshot and reappears only when the underlying file count/diff totals or deliverables list changes

#### Scenario: Clean workspace without deliverables
- **WHEN** there are no uncommitted Git changes and no session deliverables
- **THEN** the summary bar is hidden and the composer shows only the clean input card

### Requirement: Devin Left-Scope Right-Send Composer Toolbar
The main conversation composer bottom bar SHALL group scope controls on the left and delivery controls on the right, keeping permission mode visible under narrow viewports while truncating the model name first. Task form composers (`.cf-box--task`) MUST remain unaffected.

#### Scenario: Toolbar control ordering
- **WHEN** the main conversation composer renders
- **THEN** the left side displays `+` (attach files), `[/]` (slash command trigger), shield `PermPicker` (`flex-shrink: 0`), and the workspace / Git chip; the right side displays `Model` + `EffortPicker` (`min-width: 0; flex-shrink: 1`), `ContextRing`, and a fixed-width circular `28×28px` Send/Stop button

#### Scenario: Slash command button preserves existing draft
- **WHEN** the user clicks the `[/]` button with an empty input
- **THEN** the editor inserts `/` and focuses the cursor after `/` to open the slash command suggestion popover
- **WHEN** the user clicks the `[/]` button while text is already present
- **THEN** the existing draft is not overwritten

#### Scenario: High context usage ring color
- **WHEN** the active conversation context usage ratio reaches `>= 55%`
- **THEN** the `ContextRing` active arc renders in warning/amber tone rather than neutral gray

### Requirement: Read-Only Workspace Diff and Deliverables Review Pane
The right-hand `RightSideDock` SHALL support a `changes` tab (`WorkspaceDiffPane`) that renders read-only per-file diffs for Git repositories or deliverable listings for non-Git sessions, while keeping all Git mutating actions inside `GitWidget`.

#### Scenario: Default collapsed file list and lazy diff loading
- **WHEN** the user clicks `查看变更` on a Git repository with multiple changed files
- **THEN** the right pane opens showing a read-only safety note (`提交与回退保留在输入框 Git 菜单中`) and a collapsed list of files with status letter and `+add`/`−del` counts; expanding a file lazily fetches and displays its unified diff lines against `HEAD`

#### Scenario: Unborn HEAD and untracked files
- **WHEN** the Git repository has no commits yet (`HEAD` unborn) or contains untracked files
- **THEN** `git:review-summary` counts additions across staged/unstaged/untracked text files (marking binary files as binary) and `git:review-file-diff` renders added lines without failing

#### Scenario: Read-only security boundary
- **WHEN** `git:review-summary` or `git:review-file-diff` runs in the main process
- **THEN** all directory and file paths MUST be validated with `assertInside` / `insideRootFlags` and commands execute via `execFile` without shell interpolation

#### Scenario: Lossless three-tab coexistence in RightSideDock
- **WHEN** two or more of `changes`, `preview`, and `sidechat` are open in the same session
- **THEN** `RightSideDock` renders a segmented tab switcher (`变更` / `预览` / `侧边提问`), keeps inactive panes mounted via `hidden`, and switching or closing the pane preserves main chat scroll position, composer draft text, expanded diff cards, preview state, and side-chat drafts
