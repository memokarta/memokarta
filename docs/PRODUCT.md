# Product

[Overview](../README.md) · [Sharing](ACCESS.md) · [Collaboration](COLLABORATION.md) · [Agent workflows](MCP.md)

MIND is a personal visual workspace that also supports organizations. A user
can build a moodboard, research a decision, design a game, or review an API.
An external agent can gather and organize material. The user can reshape it
at any point and hand a selection back for further work.

## Home and navigation

Each workspace opens on its own infinite home board. A new board starts empty
with just the tools. Double-click to make a note or paste a link. Nest boards
to give a topic more room. Folders and tags are optional. A user can organize
a whole workspace without creating a project or choosing a taxonomy.

Use the workspace switcher to move between personal and organization spaces.
Breadcrumbs, direct links, and a keyboard-accessible command palette make
deeply nested content reachable. Search across the active workspace, filter by
type or property, and open a result in context. Keep an inspector beside the
canvas for details, sources, backlinks, and revision history.

## Ways to work

| Surface | Interaction |
|---|---|
| Board | Pan and zoom, drop references, arrange cards, and nest other boards |
| Mind map | Branch from an idea, name connections, lay out a selection automatically, and adjust it by hand |
| Document | Write long-form rich text, embed references, and select passages for follow-up |
| Collection | View items as rows or cards, define properties, and sort or filter a saved view |
| Whiteboard | Draw freehand, add shapes and arrows, group objects, and organize an area with frames and columns |

Built-in content includes sticky notes, text cards, checklists, images, files,
bookmarks with previews, documents, nested boards, and structured records.
Users and agents can extend records with properties and relations. One item
can appear in a document, on multiple boards, and in a collection. Moving its
card on one board leaves its other placements alone.

Select cards and choose **Create collection from selection** or open an
existing collection and choose **Add cards**. A collection can also include
items matching any of its tags. Removing a card from the collection leaves
the original on the board. In a document, **Link a card** inserts a live
reference and creates a backlink on the card.

### Editing expectations

- Support multi-selection, lasso selection, resizing, grouping, alignment,
  snapping, undo, redo, and keyboard shortcuts.
- Give people and authorized agents the same ability to create and edit
  content. Show live cursors, selections, presence, and who made each change.
- Preserve deliberate placement when new material arrives. Apply automatic
  layout to a selected group or a new branch. Rearrange the entire board only
  when the user asks for it.
- Apply edits immediately, with revision history and restore. Let a user
  inspect a group of agent edits together.
- Capture a request against cards, an area, or a text range. Keep it attached
  to the selection so an agent can pick it up after the browser closes.

## Carrying the analysis dashboard forward

Reuse the React and Vite dashboard foundation where it fits. Preserve its
project switcher and breadcrumbs as workspace and board navigation, its
search and filters, the detail sheet, image previews, source links, theme
switcher, and the interactive diagram with highlighted connections. Adapt
area capture and the feedback preview to create a portable MCP request.

The Rating Facade review illustrates how general features fit together.

| Material from the review | Representation in MIND |
|---|---|
| Project and scenarios | A board with nested boards or named frames |
| Figma screens | Image cards with links to the original frames |
| API catalog | A collection with method, path, status, and detail properties |
| Data dependencies | Labeled arrows between screens and API cards |
| Merge request findings | Reports with linked evidence and decisions |
| Area feedback | Selected items, an optional image preview, and an instruction |

The same components should work for unrelated topics. Keep domain-specific
fields in user content. The product needs no bundled company data, static
project registry, or dependency on a particular AI host.

## Visual direction

Draw on Milanote for spatial organization, Obsidian for linked knowledge,
and Excalidraw for sketching. Keep navigation quiet so the board can be
expressive. Give cards rich previews and distinctive shapes, and use a
subtly textured canvas, contextual floating tools, and clear selection outlines.

Make movement feel responsive. Show a lift on pickup, a precise snap during
alignment, a soft landing on drop, and a short reveal when an agent adds a
group. Keep the viewport steady while others edit. Respect reduced motion,
keyboard navigation, and light, dark, and system themes. Preserve the original
colors of imported artwork and screenshots.

The interface supports English and Russian. Switch languages from the
sign-in screen or the account menu. Desktop is the primary editing surface.
Mobile supports viewing shared work, capturing links, images and notes, and
making basic edits. The initial product assumes a server connection. Hosted
access is free during development.
