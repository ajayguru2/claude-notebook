# Claude Notebook -- iPad App UI/UX Design Specification
## Version 0.1 | March 2026

---

## 1. Design Philosophy

Claude Notebook is an Apple Pencil-first iPad app for developers who want to
visually explore a codebase while conversing with Claude Code instances running
on their Mac. The core metaphor is a **developer's physical desk**: the left
side holds a structured map of the project (the "atlas"), while the right side
is an infinite sheet of paper where you sketch, annotate, and talk to Claude.

**Design pillars:**

- **Spatial memory** -- position matters. Users remember *where* they placed a
  conversation or annotation, not what tab number it was in.
- **Pencil gravity** -- every primary interaction should feel natural with Apple
  Pencil. Finger gestures are for navigation; Pencil is for creation.
- **Progressive disclosure** -- the default view is simple (graph + canvas).
  Power features (instance management, layers, history) are one gesture away.
- **Contextual coupling** -- selecting nodes on the graph *automatically*
  enriches the right-side canvas. The two halves are not independent panels;
  they are coupled surfaces.

---

## 2. Global Layout

### 2.1 The Split

The app uses a **resizable two-pane split** in landscape orientation.

```
+------------------------------------------------------------------+
|  [=] Claude Notebook          [repo: my-app]     [@] [?] [gear]  |
+------------------------------------------------------------------+
|                        |.|                                        |
|                        |.|                                        |
|     GRAPH ATLAS        |.|         SCRATCHPAD CANVAS              |
|     (repo structure)   |.|         (infinite canvas)              |
|                        |.|                                        |
|                        |.|                                        |
|                        |.|                                        |
|                        |.|                                        |
|                        |.|                                        |
+------------------------------------------------------------------+
|  [context: /src/components]  |  [2 instances]  [layers]  [+new]  |
+------------------------------------------------------------------+
```

**Split behavior:**

| Aspect              | Detail                                               |
|----------------------|------------------------------------------------------|
| Default ratio        | 35% graph : 65% canvas                              |
| Resize               | Drag the center divider (the `|.|` column)          |
| Collapse left        | Swipe divider to left edge, or double-tap divider    |
| Collapse right       | Swipe divider to right edge (full-screen graph)      |
| Snap points          | 25%, 35%, 50%, 65%, 0% (hidden), 100% (hidden)     |
| Transition           | Spring animation, 0.3s                               |
| iPad multitasking    | Supports Split View & Slide Over at system level     |

When the graph is collapsed, a small floating pill appears at the left edge
of the canvas so the user can swipe it back open:

```
+------------------------------------------------------------------+
| [=]  Claude Notebook          [repo: my-app]    [@] [?] [gear]   |
+------------------------------------------------------------------+
|[G]                                                                |
|[r]           FULL-WIDTH SCRATCHPAD CANVAS                         |
|[a]                                                                |
|[p]                                                                |
|[h]                                                                |
|                                                                   |
|                                                                   |
+------------------------------------------------------------------+
```

The `[Graph]` pill is a thin 24pt-wide vertical tab. Tapping it or swiping
right from the left edge restores the graph pane.

### 2.2 Top Bar

A thin (44pt) translucent top bar provides global controls:

```
+------------------------------------------------------------------+
| [hamburger]  Claude Notebook   [repo-selector v]   [@] [?] [gear]|
+------------------------------------------------------------------+
```

- **Hamburger** -- opens a slide-over panel listing recent repos and sessions.
- **Repo selector** -- dropdown to switch repositories (connects to Mac via
  the Claude Code CLI bridge).
- **[@]** -- account / connection status to the Mac host.
- **[?]** -- help / onboarding overlays.
- **[gear]** -- settings (appearance, Pencil sensitivity, instance defaults).

### 2.3 Bottom Bar (Status Strip)

A 36pt bottom bar shows contextual status:

```
+------------------------------------------------------------------+
| [folder icon] /src/components  |  [2/5 instances]  [layers] [+]  |
+------------------------------------------------------------------+
```

- **Left segment** -- shows the currently scoped context folder. Tapping it
  opens a breadcrumb popover to navigate up the tree.
- **Center segment** -- instance count (active / total). Tapping opens the
  Instance Manager sheet.
- **[layers]** -- canvas layer selector.
- **[+]** -- quick-launch a new Claude Code instance with current context.

---

## 3. The Graph Atlas (Left Pane)

### 3.1 Visual Style

The graph renders the repository as an **interactive radial node graph**
(not a flat tree). Folders are large circular nodes; files are smaller dots
clustered around their parent folder. This creates a galaxy-like topology
that rewards spatial navigation.

```
              GRAPH ATLAS
    +----------------------------+
    |                            |
    |        (src)               |
    |       / |  \               |
    |    (comp) (utils) (hooks)  |
    |    / | \     |       |     |
    |  [B] [H] [N] [f]   [u]    |
    |                            |
    |       (assets)             |
    |       /     \              |
    |    (img)   (fonts)         |
    |                            |
    |  ~~~~~~~~~~~~~~~~~~~~~~~~  |
    |  [search...............]   |
    +----------------------------+
```

**Legend:**

| Symbol     | Meaning                                              |
|------------|------------------------------------------------------|
| `(name)`   | Folder node -- large circle (40-60pt diameter)       |
| `[X]`      | File node -- small circle (16-24pt diameter)         |
| Lines      | Parent-child edges, subtle gray, slightly curved     |

### 3.2 Node Appearance

**Folder nodes:**

```
    .-------.
   /  56 files \       <-- file count inside
  |    src/     |       <-- folder name below
   \  [icon]   /       <-- folder icon (SF Symbol)
    '-------'
```

- Circle fill: translucent system teal (idle), solid blue (selected/scoped).
- Size scales with number of descendants (min 40pt, max 80pt).
- A subtle "breathing" glow animation when the folder is the active context.
- Badge in top-right corner if a Claude instance is operating on files
  within this folder (shows instance count).

**File nodes:**

- Small filled circles, color-coded by file type:
  - `.ts/.tsx` -- blue
  - `.css/.scss` -- pink
  - `.json` -- orange
  - `.md` -- green
  - `.test.*` -- yellow
  - Other -- gray
- On hover/Pencil-hover: tooltip with filename and size.
- On tap: quick-preview popover (first 30 lines of code, read-only).

### 3.3 Graph Interactions

| Gesture                        | Action                                    |
|---------------------------------|-------------------------------------------|
| **Pinch**                       | Zoom in/out on the graph                 |
| **Two-finger drag**             | Pan the graph                            |
| **Tap folder node**             | Expand/collapse children (toggle)        |
| **Long-press folder node**      | Open context menu (scope, open, info)    |
| **Double-tap folder node**      | **Scope as primary context** (key action)|
| **Tap file node**               | Show code preview popover                |
| **Pencil tap on folder**        | Same as double-tap: scope context        |
| **Pencil drag from folder**     | Drag a "context card" onto the canvas    |
| **Search bar (bottom of pane)** | Filter/highlight nodes by name or path   |

### 3.4 Scoping Context

When a folder is scoped as primary context:

1. The folder node turns solid blue with a pulsing border.
2. All descendant nodes brighten; non-descendant nodes dim to 30% opacity.
3. The bottom bar updates to show the scoped path.
4. Any new Claude Code instance launched will use this folder as its
   working context.
5. A small "x" appears on the scoped node to clear the scope.

**Multi-scope** (power feature): The user can hold the Command key (via
keyboard) or use a two-finger tap to add additional folders to the scope.
Multiple scoped folders show as blue, and the bottom bar shows them
comma-separated.

```
    SCOPED STATE
    +----------------------------+
    |                            |
    |        (src) [dim]         |
    |       / |  \               |
    |  [COMP]  (utils) (hooks)  |
    |  /blue\   [dim]   [dim]   |
    | glow   \                   |
    | [B][H][N] bright           |
    |                            |
    |  (assets) [dim]            |
    |                            |
    +----------------------------+
```

---

## 4. The Scratchpad Canvas (Right Pane)

### 4.1 Canvas Model

The scratchpad is an **infinite zoomable canvas** (like Freeform or Miro)
with support for:

- Freehand drawing (Apple Pencil)
- Text blocks (typed or handwritten-to-text)
- Claude Code instance cards (pinned to canvas positions)
- Image/screenshot drops
- Connector lines between elements
- Sticky notes

The canvas has a subtle dot-grid background (like engineering paper) that
fades as you zoom out and sharpens as you zoom in.

```
    SCRATCHPAD CANVAS (zoomed-in view)
    +----------------------------------------------+
    |  . . . . . . . . . . . . . . . . . . . . .  |
    |  .  +==================+ . . . . . . . . .  |
    |  .  | Claude #1        | . . [handwritten]  |
    |  .  | ctx: /src/comp   | .  /  notes here   |
    |  .  |------------------| . /   about the    |
    |  .  | > fix the bug in | .    component     |
    |  .  |   Button.tsx ... | . . . . . . . . .  |
    |  .  |                  | . . . . . . . . .  |
    |  .  | [response area]  | . +----------+ . . |
    |  .  | ...              | . | Sticky:  | . . |
    |  .  +==================+ . | TODO     | . . |
    |  . . . . . . . . . . . .  +----------+ . . |
    |  . . . . . . . . . . . . . . . . . . . . .  |
    +----------------------------------------------+
    | [pen] [eraser] [select] [text] [sticky] [img]|
    +----------------------------------------------+
```

### 4.2 Canvas Tools (Bottom Toolbar)

A floating toolbar sits at the bottom of the canvas pane (or can be
repositioned by dragging). It contains drawing and creation tools:

```
    +--------------------------------------------------+
    | [pen v] [marker] [eraser] | [select] [text] [T]  |
    | [sticky] [image] [link]   | [undo] [redo] [more] |
    +--------------------------------------------------+
```

| Tool         | Behavior                                             |
|--------------|------------------------------------------------------|
| **Pen**      | Freehand ink with Apple Pencil. Pressure-sensitive.  |
|              | Dropdown for color, thickness, opacity.              |
| **Marker**   | Translucent highlighter stroke.                      |
| **Eraser**   | Erase ink strokes (pixel or object mode).            |
| **Select**   | Lasso or rectangle selection of canvas objects.      |
| **Text**     | Place a text block; keyboard appears for typing.     |
| **[T]**      | Handwriting-to-text conversion (Scribble enhanced).  |
| **Sticky**   | Drop a colored sticky note.                          |
| **Image**    | Insert image from Photos, Files, or screenshot.      |
| **Link**     | Draw a connector arrow between two objects.          |
| **Undo/Redo**| Standard undo/redo stack.                            |
| **More**     | Layer management, export, clear canvas.              |

### 4.3 Canvas Navigation

| Gesture                        | Action                                |
|---------------------------------|---------------------------------------|
| **Two-finger pinch**            | Zoom in/out                          |
| **Two-finger drag**             | Pan the canvas                       |
| **Double-tap (two fingers)**    | Zoom to fit all content              |
| **Apple Pencil touch**          | Draw with current tool               |
| **Apple Pencil double-tap**     | Toggle between pen and eraser        |
|                                 | (respects system Pencil settings)    |
| **Finger tap on object**        | Select that object                   |
| **Finger long-press on canvas** | Open contextual creation menu        |
| **Finger drag on object**       | Move the object                      |

### 4.4 Layers

The canvas supports layers so that drawings, Claude responses, and
annotations can be independently shown/hidden:

- **Layer 0 (Base)** -- dot-grid background (locked)
- **Layer 1 (Ink)** -- all freehand drawing
- **Layer 2 (Claude)** -- all Claude instance cards and responses
- **Layer 3 (Notes)** -- sticky notes and text blocks
- **Custom layers** -- user-created

The layer selector is accessible from the bottom status bar `[layers]`
button, which opens a compact popover:

```
    +-------------------+
    | LAYERS            |
    |                   |
    | [eye] Ink       1 |
    | [eye] Claude    2 |
    | [eye] Notes     3 |
    | [eye] Sketches  4 |
    |                   |
    | [+ Add Layer]     |
    +-------------------+
```

Tapping the eye icon toggles visibility. Drag to reorder.

---

## 5. Claude Code Instances

### 5.1 Instance Cards

Each Claude Code instance appears on the canvas as a **card** -- a
rounded-rectangle surface that can be positioned, resized, and
connected to other canvas elements.

**Card anatomy (default / collapsed state):**

```
    +====================================+
    | [status dot] Claude #1       [-.x] |
    | ctx: /src/components               |
    +====================================+
    | > fix the hover state on Button    |
    | ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~   |
    | Working on it...                   |
    | [=========>        ] 45%           |
    +====================================+
```

**Card anatomy (expanded state):**

```
    +=============================================+
    | [green dot] Claude #1                [-.x]  |
    | ctx: /src/components                        |
    +==============================================+
    |                                              |
    | USER (12:04 PM)                              |
    | > fix the hover state on Button.tsx          |
    |                                              |
    | CLAUDE (12:04 PM)                            |
    | I'll look at Button.tsx and fix the hover    |
    | state. Let me check the current styles...    |
    |                                              |
    | [code block]                                 |
    | - Button.tsx (modified)                      |
    | + Added :hover transition                    |
    |                                              |
    | Done. The hover state now uses a 200ms       |
    | ease-in-out transition on background-color.  |
    |                                              |
    +==============================================+
    | [pencil-input area........................]  |
    | [send]                        [attach] [mic] |
    +==============================================+
```

**Card dimensions:**

| State      | Width       | Height                   |
|------------|-------------|--------------------------|
| Collapsed  | 320pt       | 100pt                    |
| Default    | 400pt       | 360pt                    |
| Expanded   | 480pt       | 520pt (or user-resized)  |
| Maximized  | Full canvas width minus 32pt margin | ~90% height |

### 5.2 Card Visual States

| State          | Indicator                                          |
|----------------|----------------------------------------------------|
| **Idle**       | Gray status dot, muted border                     |
| **Thinking**   | Amber pulsing dot, animated border shimmer         |
| **Responding** | Green dot, content streaming in                    |
| **Error**      | Red dot, error message in card body                |
| **Complete**   | Green dot (steady), full response visible          |
| **Scoped**     | Blue left-border accent matching scoped folder     |

### 5.3 Card Interactions

| Gesture                          | Action                              |
|-----------------------------------|-------------------------------------|
| **Tap card header**               | Toggle collapse/expand             |
| **Pencil write in input area**    | Handwriting-to-text input (Scribble)|
| **Finger drag card header**       | Move card on canvas                |
| **Pinch card corner**             | Resize card                        |
| **Long-press card**               | Context menu (duplicate, archive,  |
|                                   | change context, export, delete)    |
| **Swipe left on card header**     | Quick-archive (slide off-canvas)   |
| **Drag from graph node to card**  | Change the card's context scope    |
| **Pencil draw line from card**    | Create connector to another object |

### 5.4 Input Methods for Claude Instances

Users can send messages to a Claude instance in multiple ways:

1. **Type** -- tap the input area, use keyboard.
2. **Scribble** -- write with Apple Pencil directly in the input area;
   iPadOS converts to text.
3. **Voice** -- tap mic icon for dictation.
4. **Sketch input** -- draw a sketch or annotate a screenshot, then
   attach it to the message (Claude interprets the visual).
5. **Drag-and-drop** -- drag a file node from the graph onto the card
   to attach it as context.

### 5.5 Launching a New Instance

**Method 1: Quick launch from bottom bar**
Tap `[+]` in the bottom status bar. A new card appears at the center of the
visible canvas area with the current scoped context pre-filled.

**Method 2: Long-press on empty canvas**
A radial menu appears:

```
           [Claude]
          /        \
    [Sticky]      [Text]
          \        /
           [Image]
```

Selecting "Claude" spawns a new card at that position.

**Method 3: Pencil drag from graph**
Drag a folder node from the graph atlas onto the canvas. A new Claude
instance card drops at the release point, pre-scoped to that folder.

**Method 4: Command palette**
Swipe down with three fingers (or press Cmd+K with keyboard) to open
command palette. Type "new instance" or "new claude".

---

## 6. Cross-Pane Interactions

### 6.1 Drag Context from Graph to Canvas

This is the signature interaction of the app. The user can Pencil-drag a
folder node from the graph and drop it onto:

- **Empty canvas space** -- creates a new Claude instance scoped to
  that folder.
- **An existing instance card** -- updates that card's context scope.
  A confirmation toast appears: "Context updated to /src/hooks".
- **A sticky note** -- pastes the folder path as text.

During the drag, a translucent "context badge" follows the Pencil:

```
    GRAPH             |  CANVAS
                      |
    (src)             |
      \               |
      (hooks)----drag-|----> [/src/hooks]  (translucent badge)
                      |           |
                      |           v
                      |    +==============+
                      |    | Claude #3    |
                      |    | ctx: updated |
                      |    +==============+
```

### 6.2 Tap Graph Node to Highlight on Canvas

When the user taps a folder or file in the graph, any Claude instance
cards on the canvas that reference that path will briefly flash/pulse
with a highlight border. This helps the user find related conversations.

### 6.3 Tap Instance Card to Highlight on Graph

Conversely, tapping an instance card on the canvas will highlight its
scoped folder(s) in the graph atlas with a momentary pulse.

### 6.4 File Change Indicators

When a Claude instance modifies a file, the corresponding file node in
the graph atlas shows an animated "modified" indicator (an orange dot).
Tapping it shows a diff preview popover.

---

## 7. Instance Manager

Accessible via the instance count in the bottom bar or via Cmd+I.
Appears as a **sheet** sliding up from the bottom (half-height by default,
draggable to full height).

```
    +--------------------------------------------------+
    |  INSTANCE MANAGER                          [done] |
    +--------------------------------------------------+
    |                                                   |
    |  ACTIVE (2)                                       |
    |  +---------------------------------------------+ |
    |  | [green] #1 "Button fix"                      | |
    |  | ctx: /src/components  |  3 messages  | 2m ago| |
    |  +---------------------------------------------+ |
    |  | [amber] #2 "API refactor"                    | |
    |  | ctx: /src/api         |  12 messages | 5m ago| |
    |  +---------------------------------------------+ |
    |                                                   |
    |  ARCHIVED (3)                                     |
    |  +---------------------------------------------+ |
    |  | [gray] #3 "Test setup"  |  archived 1h ago  | |
    |  +---------------------------------------------+ |
    |  | [gray] #4 "Docs update" |  archived 2h ago  | |
    |  +---------------------------------------------+ |
    |                                                   |
    |  [+ New Instance]                                 |
    +--------------------------------------------------+
```

**Instance Manager features:**

- Tap an instance row to scroll the canvas to that card and select it.
- Swipe left on a row to archive/delete.
- Drag rows to reorder.
- Each row shows: status indicator, user-given name (or auto-generated
  from first message), context path, message count, last activity time.

---

## 8. Navigation & Zoom

### 8.1 Minimap

When the canvas is zoomed in, a small minimap appears in the bottom-right
corner of the canvas pane (similar to VS Code's minimap but 2D). It shows
a bird's-eye view of all canvas objects with a highlighted viewport
rectangle.

```
    +-----------+
    |  . .  []  |
    |    [view] |
    |  []    .  |
    +-----------+
```

- Drag the viewport rectangle to pan.
- Tap anywhere on the minimap to jump there.
- The minimap auto-hides after 3 seconds of inactivity; reappears on
  zoom/pan.
- Can be permanently dismissed via settings.

### 8.2 Zoom Levels

| Level           | What's visible                                   |
|-----------------|--------------------------------------------------|
| **Overview**    | All cards shown as small colored rectangles.     |
| (< 25% zoom)   | Labels are hidden. Good for spatial orientation. |
| **Working**     | Cards show header + last message summary.        |
| (25%-75% zoom)  | Default zoom level.                             |
| **Focused**     | Full card content visible. Drawing is precise.   |
| (75%-150% zoom) | Ideal for Pencil work and reading responses.    |
| **Detail**      | Pixel-level drawing. Code blocks are large.      |
| (> 150% zoom)   | For fine annotation work.                       |

### 8.3 Quick Navigation

| Shortcut                     | Action                              |
|-------------------------------|-------------------------------------|
| **Double-tap two fingers**    | Zoom to fit all content            |
| **Three-finger swipe down**   | Command palette                    |
| **Cmd + 1**                   | Focus graph pane                   |
| **Cmd + 2**                   | Focus canvas pane                  |
| **Cmd + 0**                   | Reset zoom to 100%                 |
| **Cmd + N**                   | New Claude instance                |
| **Cmd + I**                   | Toggle Instance Manager            |
| **Cmd + L**                   | Toggle Layer panel                 |
| **Cmd + F**                   | Search (graph or canvas)           |
| **Cmd + Shift + F**           | Search across all instance chats   |

---

## 9. Key Screens & States

### 9.1 First Launch / Empty State

```
+------------------------------------------------------------------+
|  [=] Claude Notebook                              [@] [?] [gear]  |
+------------------------------------------------------------------+
|                         |.|                                       |
|                         |.|                                       |
|   Connect a Repository  |.|    Welcome to Claude Notebook        |
|                         |.|                                       |
|   Your Mac is running   |.|    Select a repository on the left   |
|   Claude Code CLI v2.3  |.|    to begin exploring.               |
|                         |.|                                       |
|   [  Open Repository  ] |.|    Or draw anything here to start    |
|   [  Recent Repos  v  ] |.|    sketching.                        |
|                         |.|                                       |
|                         |.|              [pencil icon]            |
|                         |.|     Start drawing with Apple Pencil   |
|                         |.|                                       |
+------------------------------------------------------------------+
```

### 9.2 Repository Loaded / No Instances Yet

```
+------------------------------------------------------------------+
|  [=] Claude Notebook       [my-app v]             [@] [?] [gear] |
+------------------------------------------------------------------+
|                       |.|  . . . . . . . . . . . . . . . . . .   |
|       (root)          |.|  . . . . . . . . . . . . . . . . . .   |
|      / | \ \          |.|  . . . . . . . . . . . . . . . . . .   |
|  (src)(pub)(pkg)      |.|  .  Double-tap a folder in the graph . |
|   /|\    |            |.|  .  to set context, then tap [+] to  . |
| (c)(u)(h) [i]        |.|  .  launch a Claude Code instance.   . |
| /|\ |  |             |.|  . . . . . . . . . . . . . . . . . .   |
|[B][H][N][f][u]        |.|  .  Or drag a folder here to begin.  . |
|                       |.|  . . . . . . . . . . . . . . . . . .   |
|                       |.|  . . . . . . . . . . . . . . . . . .   |
| [search............]  |.|  . . . . . . . . . . . . . . . . . .   |
+------------------------------------------------------------------+
| [context: none]           |  [0 instances]    [layers]     [+]   |
+------------------------------------------------------------------+
```

### 9.3 Active Session (Primary Working State)

```
+------------------------------------------------------------------+
|  [=] Claude Notebook       [my-app v]             [@] [?] [gear] |
+------------------------------------------------------------------+
|                      |.|  . . . . . . . . . . . . . . . . . . .  |
|       (root)         |.|  . +==================+ .  ~~~~~~~~~ .  |
|      / |  \          |.|  . | [g] Claude #1    | . / pencil  \.  |
|  [SRC] (pub)(pkg)    |.|  . | ctx: /src/comp   | ./  notes   / . |
|   /|\    |    |      |.|  . |------------------| .  here    /  . |
| [COMP](u)(h) [i][p]  |.|  . | > fix Button hov | . ~~~~~~~~~ .  |
| /|\ |  |            |.|  . | ...              | . . . . . . .   |
|[B][H][N][f][u]       |.|  . | [response text]  | .+---------+.  |
|   bright             |.|  . +==================+ .| Sticky: |.  |
|                      |.|  . . . . . . . . . . . .| ref #42 |.  |
| [search............] |.|  . . +===============+. .+---------+.  |
|                      |.|  . . | [a] Claude #2 |. . . . . . . .  |
|                      |.|  . . | ctx: /src/api |. . . . . . . .  |
|                      |.|  . . +===============+. . . . . . . .  |
+------------------------------------------------------------------+
| [ctx: /src/components]    | [2 instances] [layers]         [+]  |
+------------------------------------------------------------------+
```

### 9.4 Focused Instance (Maximized Card)

When double-tapping a card header, the card expands to fill most of
the canvas:

```
+------------------------------------------------------------------+
|  [=] Claude Notebook       [my-app v]             [@] [?] [gear] |
+------------------------------------------------------------------+
|                      |.| +======================================+|
|       (root)         |.| | [green] Claude #1              [_.x]||
|      / |  \          |.| | ctx: /src/components                 ||
|  [SRC] (pub)(pkg)    |.| |======================================||
|   /|\                |.| |                                       ||
| [COMP](u)(h)         |.| | USER (12:04 PM)                      ||
|  /|\                 |.| | > fix the hover state on Button.tsx   ||
| [B][H][N]            |.| |                                       ||
|                      |.| | CLAUDE (12:04 PM)                     ||
|                      |.| | I found the issue in Button.tsx.      ||
|                      |.| | The :hover pseudo-class was missing   ||
|                      |.| | the transition property.              ||
|                      |.| |                                       ||
|                      |.| | [code diff block]                     ||
|                      |.| |                                       ||
|                      |.| | Applied the fix. Testing now...       ||
|                      |.| |======================================||
|                      |.| | [input..........................][go] ||
| [search............] |.| +======================================+|
+------------------------------------------------------------------+
| [ctx: /src/components]    | [2 instances] [layers]         [+]  |
+------------------------------------------------------------------+
```

### 9.5 Graph Collapsed (Canvas-Only Mode)

```
+------------------------------------------------------------------+
|  [=] Claude Notebook       [my-app v]             [@] [?] [gear] |
+------------------------------------------------------------------+
|[G] . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  |
|[r] . +==================+ . . . . . . . .~~~~~~~~~~~~~~ . . . .  |
|[a] . | [g] Claude #1    | . . . . . . . / sketch of   \  . . .  |
|[p] . | ctx: /src/comp   | . . . . . . ./  architecture  \ . . .  |
|[h] . |------------------| . . . . . .  \  diagram here  / . . .  |
|[ ] . | > fix Button hov | . . . . . . . ~~~~~~~~~~~~~~  . . . .  |
|    . | [response...]    | . . . . . . . . . . . . . . . . . . .  |
|    . +==================+ . +===============+ . . . . . . . . .  |
|    . . . . . . . . . . . . | [a] Claude #2 | . . +---------+ .  |
|    . . . . . . . . . . . . | ctx: /src/api | . . | Sticky  | .  |
|    . . . . . . . . . . . . +===============+ . . | note    | .  |
|    . . . . . . . . . . . . . . . . . . . . . . . +---------+ .  |
|    . . . . . . . . . . . . . . . . . . . . . . . . [minimap] .  |
+------------------------------------------------------------------+
| [ctx: /src/components]    | [2 instances] [layers]         [+]  |
+------------------------------------------------------------------+
```

---

## 10. Apple Pencil Interactions (Detailed)

### 10.1 Pencil vs. Finger Distinction

The app strictly separates Pencil and finger roles:

| Input            | Role                                              |
|------------------|---------------------------------------------------|
| **Apple Pencil** | **Create**: draw, write, annotate, tap to scope   |
| **Finger**       | **Navigate**: pan, zoom, select, move objects      |

This separation is the default. Users can override it in settings to allow
finger drawing (for users without a Pencil).

### 10.2 Pencil-Specific Gestures

| Pencil Gesture                          | Action                         |
|------------------------------------------|--------------------------------|
| **Pencil tip touch + draw**              | Ink stroke with current tool  |
| **Pencil tip tap (on folder node)**      | Scope that folder as context  |
| **Pencil tip tap (on file node)**        | Open code preview popover     |
| **Pencil tip tap (on instance card)**    | Select / expand card          |
| **Pencil drag (from graph node)**        | Drag context to canvas        |
| **Pencil draw line between two cards**   | Create visual connector       |
| **Pencil draw circle around area**       | Lasso-select enclosed objects  |
| **Pencil double-tap (barrel button)**    | Toggle pen/eraser             |
| **Pencil hover (iPadPro M2+)**          | Show tooltips, preview cursor |
| **Pencil squeeze (Apple Pencil Pro)**    | Open tool palette at cursor   |

### 10.3 Scribble Integration

All text input areas in the app support iPadOS Scribble:

- Instance card input fields
- Sticky note bodies
- Text blocks on canvas
- Search bar in graph pane
- Command palette

The user can write naturally with Apple Pencil and the system converts
handwriting to typed text.

---

## 11. Color System & Visual Design

### 11.1 Color Palette

The app uses a muted, professional palette that works in both light and
dark mode. The canvas background is intentionally neutral so that
hand-drawn annotations and instance cards stand out.

| Element                | Light Mode            | Dark Mode              |
|------------------------|-----------------------|------------------------|
| App background         | #F5F5F7 (warm gray)  | #1C1C1E (system dark)  |
| Canvas background      | #FFFFFF              | #2C2C2E                |
| Dot grid               | #E5E5EA              | #3A3A3C                |
| Graph pane background  | #F2F2F7              | #1C1C1E                |
| Folder node (idle)     | #007AFF at 20%       | #0A84FF at 20%         |
| Folder node (scoped)   | #007AFF solid        | #0A84FF solid          |
| Instance card border   | #D1D1D6              | #48484A                |
| Instance card bg       | #FFFFFF              | #2C2C2E                |
| Status: idle           | #8E8E93 (gray)       | #8E8E93                |
| Status: thinking       | #FF9F0A (amber)      | #FFD60A                |
| Status: active         | #30D158 (green)      | #30D158                |
| Status: error          | #FF3B30 (red)        | #FF453A                |
| Pencil ink default     | #000000              | #FFFFFF                |

### 11.2 Typography

- **App chrome** -- SF Pro, system standard sizes.
- **Instance card headers** -- SF Pro Medium, 15pt.
- **Instance card body** -- SF Pro, 14pt.
- **Code blocks** -- SF Mono, 13pt.
- **Graph node labels** -- SF Pro Medium, 12pt.
- **Status bar** -- SF Pro, 12pt.

### 11.3 Iconography

All icons use SF Symbols for system consistency:

- Folder nodes: `folder.fill`
- File nodes: `doc.fill` (generic), `swift` (Swift), `chevron.left.forwardslash.chevron.right` (code)
- Claude instance: `bubble.left.and.text.bubble.right`
- Pencil tool: `pencil.tip`
- Eraser: `eraser.fill`
- Sticky: `note.text`
- Layers: `square.3.layers.3d`

---

## 12. Animations & Transitions

| Trigger                       | Animation                              |
|--------------------------------|----------------------------------------|
| Scope folder                  | Node scales 1.0 -> 1.1, blue fill     |
|                               | fades in (0.3s ease-out). Non-scoped   |
|                               | nodes fade to 30% opacity (0.5s).      |
| Launch instance               | Card drops from top with spring bounce |
|                               | (0.4s, damping 0.7).                   |
| Collapse/expand card          | Height animates with spring (0.3s).    |
| Drag context badge            | Badge follows Pencil with 2-frame lag  |
|                               | for natural feel. Drop triggers ripple.|
| Thinking state                | Amber dot pulses (0.8s loop). Card     |
|                               | border has subtle shimmer gradient.    |
| Response streaming            | Text appears character-by-character    |
|                               | with a soft fade-in (typewriter).      |
| Pane resize                   | Content reflows with spring (0.3s).    |
| Graph node expand/collapse    | Children nodes fan out radially with   |
|                               | staggered spring (50ms stagger each).  |
| File change indicator         | Orange dot fades in, pulses twice,     |
|                               | then holds steady.                     |

---

## 13. Edge Cases & Error States

### 13.1 Connection Lost to Mac

```
+------------------------------------------------------------------+
|  [=] Claude Notebook       [my-app v]   [!DISCONNECTED] [?][gear]|
+------------------------------------------------------------------+
|                         |.|                                       |
|  Graph shows last known |.|  Canvas is still usable for drawing  |
|  state (grayed out,     |.|  and viewing past conversations.     |
|  "offline" badge).      |.|                                       |
|                         |.|  Instance cards show "Disconnected"  |
|                         |.|  in amber, with a [Retry] button.    |
|                         |.|                                       |
+------------------------------------------------------------------+
```

### 13.2 Large Repository (>10,000 files)

- Graph initially shows only top 2 levels of depth.
- Deeper levels load on demand when a folder is expanded.
- A "simplified view" toggle clusters small files into aggregate nodes
  (e.g., "47 test files" instead of individual dots).
- Search is always available and highlights matching paths.

### 13.3 Many Claude Instances (>10)

- The Instance Manager becomes the primary navigation tool.
- A "focus mode" option hides all cards except the selected one.
- Canvas minimap becomes essential; it's pinned visible when >5 cards exist.

### 13.4 Conflicting Context

If two instances are scoped to overlapping folders and both modify the same
file, a conflict badge appears on the file node in the graph. Tapping it
shows which instances touched the file, with options to view diffs or
coordinate.

---

## 14. Accessibility

- All interactive elements have minimum 44x44pt touch targets.
- VoiceOver support: graph nodes announce folder name, file count, and
  scoped status. Canvas objects are navigable in spatial order.
- Dynamic Type: all text respects system text size preferences up to XXXL.
- Reduce Motion: all animations replaced with simple cross-fades.
- High Contrast: all status colors meet WCAG AA on both light/dark backgrounds.
- Full keyboard navigation for users with external keyboards.
- Switch Control: all actions accessible through menus (no gesture-only
  features).

---

## 15. iPad Multitasking

| Mode               | Behavior                                          |
|---------------------|---------------------------------------------------|
| **Full screen**     | Standard two-pane layout as described.           |
| **Split View (1/2)**| Graph pane auto-collapses to pill. Canvas fills  |
|                     | available space. Instance cards auto-resize.      |
| **Split View (1/3)**| Compact mode: single pane with tab bar to switch |
|                     | between Graph and Canvas views.                   |
| **Slide Over**      | Compact single-pane mode (same as 1/3 Split).   |
| **Stage Manager**   | Supports resizable window. Two-pane layout       |
|                     | remains when window is >= 900pt wide; collapses   |
|                     | to single pane below that threshold.              |

---

## 16. Data Model (Conceptual)

A session in Claude Notebook consists of:

```
Session
  +-- Repository reference (path on Mac, branch, commit)
  +-- Graph state (expanded/collapsed nodes, positions, scope)
  +-- Canvas state
  |     +-- Viewport (zoom, pan position)
  |     +-- Layers[]
  |     |     +-- Ink strokes[]
  |     |     +-- Text blocks[]
  |     |     +-- Sticky notes[]
  |     |     +-- Images[]
  |     |     +-- Connectors[]
  |     +-- Instance cards[] (positions, sizes)
  +-- Claude instances[]
        +-- Instance ID
        +-- Context scope (folder path(s))
        +-- Conversation messages[]
        +-- Status (idle, thinking, active, error, archived)
        +-- User-given name
        +-- Created timestamp
        +-- Canvas position & size
```

Sessions auto-save every 30 seconds and on every significant action.
Users can explicitly save/name sessions and switch between them.

---

## 17. Summary of Key Design Decisions

| Decision                                  | Rationale                        |
|-------------------------------------------|----------------------------------|
| Resizable split (not tabs or pages)       | Both views needed simultaneously |
| Radial node graph (not tree list)         | Better spatial memory, more engaging to navigate with Pencil |
| Infinite canvas (not pages)               | Spatial positioning of conversations preserves context |
| Cards on canvas (not separate panel)      | Conversations are spatial objects, not a linear list |
| Double-tap to scope (not menu)            | Fast, direct, one-gesture action |
| Pencil = create, Finger = navigate        | Clear mental model, prevents accidental drawing |
| Layers for canvas                         | Separate ink/notes/instances for focus |
| Bottom status bar for context display     | Always visible, non-intrusive |
| Spring animations throughout              | Feels native to iPadOS, satisfying physicality |

---

*End of design specification.*
