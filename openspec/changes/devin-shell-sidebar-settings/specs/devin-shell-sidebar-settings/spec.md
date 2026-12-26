# Spec Delta: devin-shell-sidebar-settings

## ADDED Requirements

### Requirement: L-Shaped Ground Frame and Floating Island Shell
The desktop application SHALL render an L-shaped matte frame (`--layout-ground`: `#e8e7e8` light / `#0f0f0f` dark) uniting a `38px` top tab bar and a borderless `52px` left icon rail around a `10px`-rounded floating content island (`.cf-island`, `margin: 0 6px 6px 0`).

#### Scenario: Window chrome and active tab switching
- **WHEN** the user is viewing a conversation
- **THEN** the `38px` top bar displays the sidebar toggle (`⌘B`), active persona name, active session tab pill, and `+` new session trigger
- **WHEN** the user opens Settings or switches to Roster / Tasks / Bots
- **THEN** a secondary tab pill appears in the top bar with a close (`×`) button returning directly to the active conversation

#### Scenario: Chat reading width setting
- **WHEN** the user toggles `Chat width` between `default` (`668px`) and `wide` (`860px`) in Settings
- **THEN** `document.documentElement` updates `data-chat-width`, the preference persists in config, and both the transcript column and composer resize immediately

### Requirement: Workspace-Grouped Sessions Sidebar and Properties Popover
The `268px` conversation sidebar SHALL provide a clean `Sessions` header with an inbox attention filter, search toggle, and a `Properties` popover controlling grouping (`workspace` / `recent`), compact density, and forked child visibility, persisted in `config.layout`.

#### Scenario: Grouping and child-session hierarchy
- **WHEN** `Group` is set to `workspace`
- **THEN** sessions group by mounted folder (`basename(focusRoot)`) with unmounted sessions under `最近 / Recent`
- **WHEN** `Reveal child sessions` is enabled
- **THEN** forked sessions (`forkedFrom.sessionId` pointing to a visible parent) render indented beneath their parent; when disabled, non-active children collapse with a branch count badge on the parent

#### Scenario: Low-noise rows with actionable orange waiting reason
- **WHEN** a session row renders in `DevinThreadRow`
- **THEN** single-persona rows show a crisp `7px` status dot instead of a large avatar, multi-member rows keep a compact `22px` stacked face cluster, and sessions with `attention === true` display an orange (`#f58e3a`) actionable reason on the second line

### Requirement: Unboxed Direct Message Typography
Conversation messages SHALL remove outer avatar columns (`32px` gutters) so user messages render as right-aligned neutral pills without a user avatar and assistant/member messages render a compact `22px` inline speaker header above full-width unboxed prose.

#### Scenario: Assistant turn header alignment
- **WHEN** an assistant turn has a collapsible process fold or plain Markdown reply
- **THEN** the `22px` speaker avatar and name appear inline on the header row and the Markdown body spans the full reading column width

### Requirement: In-Island Grouped-Card Settings View
Opening `Preferences / Settings` SHALL render a full-island layout (`220px` searchable left navigation + centered grouped-card canvas) inside `.cf-island` instead of a fixed modal popup, keeping the active conversation mounted underneath.

#### Scenario: Synchronized preferences
- **WHEN** the user changes `Theme`, `Chat width`, `Font size`, or `会话列表默认分组` inside Settings
- **THEN** the change takes effect immediately and synchronizes with the `Sessions` sidebar `Properties` popover
