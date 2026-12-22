# Product

[Overview](../README.md) · [Sharing](ACCESS.md) · [Collaboration](COLLABORATION.md) · [MCP connections](MCP.md)

MemoKarta is a personal visual workspace that also supports organizations. A user
can build a moodboard, research a decision, design a game, or review an API.
With a connected MCP client, you can gather material in an external AI tool,
bring it onto a board, and refine it alongside other people.

## Home and navigation

Each workspace opens on its own infinite home board. A new board starts empty
with just the tools. Double-click to make a note. Paste a URL to create a
bookmark. Nest boards to give a topic more room. Add tags when they help
you find material again.

Use the workspace switcher to move between personal and organization spaces.
Use breadcrumbs to return to a parent board. Press `Ctrl+K` or `⌘K` to
search across the active workspace, filter by type or tag, and open a result.
The inspector keeps details, sources, backlinks, and revision history beside
the canvas.

## Ways to work

| Surface | Interaction |
|---|---|
| Board | Pan and zoom, drop references, arrange cards, and nest other boards |
| Mind map | Branch from an idea, name connections, lay out a selection automatically, and adjust it by hand |
| Document | Write rich text, link to original cards, and review earlier versions |
| Collection | View chosen cards and tag matches as rows, with properties in columns |
| Whiteboard | Draw freehand, add shapes and arrows, group objects, and organize an area with frames and columns |

Built-in content includes sticky notes, text cards, checklists, images, files,
bookmarks with previews, documents, nested boards, and structured records.
People and MCP clients can extend records with properties and relations. One item
can appear in a document, on multiple boards, and in a collection. Moving its
card on one board leaves its other placements alone.

Select cards and choose **Create collection from selection** or open an
existing collection and choose **Add cards**. A collection can also include
items matching any of its tags. Removing a card from the collection leaves
the original on the board. If its tags still match, it remains in the table
as **Included by tag**.

In a document, edit the title directly and press Enter to start writing.
**Link a card** inserts a live reference and creates a backlink on the card.
The header shows save status and sharing controls. Open **Details**,
**Backlinks**, or **History** at the bottom without leaving the document.

## Research with an MCP client

Open **MCP connections** from the workspace menu to connect a client or
revoke access. Give instructions in the external client. For instance, save
the cards you want compared as a named collection, then ask the client to
read it and write a summary on the same board. You can move the resulting
document, edit it, and review its history in MemoKarta.

The client can read all material visible to you in the chosen workspace.
Content editing and file uploads are separate [permissions](MCP.md#permissions-and-disconnection).
Clients that support live updates can follow specific boards or items.

## Editing expectations

- Support multi-selection, lasso selection, resizing, grouping, alignment,
  snapping, undo, redo, and keyboard shortcuts.
- Show collaborators' cursors and selections while they work. Keep browser
  and MCP changes attributable in the same revision history.
- Preserve deliberate placement when new material arrives. Apply automatic
  layout to a selected group or a new branch. Rearrange the entire board only
  when the user asks for it.
- Preserve unsaved title edits when two people rename the same document.
  Let the person editing choose which title to keep.

## Carrying the analysis dashboard forward

Reuse the React and Vite dashboard foundation where it fits. Preserve its
project switcher and breadcrumbs as workspace and board navigation, its
search and filters, the detail sheet, image previews, source links, theme
switcher, and the interactive diagram with highlighted connections. Keep
the evidence for a review together in a collection that an MCP client can
find by name and read by ID.

The Rating Facade review illustrates how general features fit together.

| Material from the review | Representation in MemoKarta |
|---|---|
| Project and scenarios | A board with nested boards or named frames |
| Figma screens | Image cards with links to the original frames |
| API catalog | A collection with method, path, status, and detail properties |
| Data dependencies | Labeled arrows between screens and API cards |
| Merge request findings | Reports with linked evidence and decisions |
| Feedback on a group of screens | A named collection of the screens and a document linking to the relevant cards |

The same components should work for unrelated topics. Keep domain-specific
fields in user content. The product needs no bundled company data, static
project registry, or dependency on a particular AI host.

## Visual direction

Draw on Milanote for spatial organization, Obsidian for linked knowledge,
and Excalidraw for sketching. Keep navigation quiet so the board can be
expressive. Give cards rich previews and distinctive shapes, and use a
subtly textured canvas, contextual floating tools, and clear selection outlines.

Make movement feel responsive. Show a lift on pickup, a precise snap during
alignment, and a soft landing on drop. Keep the viewport steady when someone
else moves a card or an MCP client adds material. Respect reduced motion,
keyboard navigation, and light, dark, and system themes. Preserve the original
colors of imported artwork and screenshots.

The interface supports English and Russian. Switch languages from the
sign-in screen or the account menu. Desktop is the primary editing surface.
Mobile supports viewing shared work, capturing links, images and notes, and
making basic edits. The initial product assumes a server connection. Hosted
access is free during development.
