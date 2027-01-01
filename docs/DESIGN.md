# Design

Two interfaces share one identity: the public site in `site/` and the app in `frontend/`. This page records what they are for and the decisions behind them.

## Who it is for

- **New on a project.** Wants to know where something is done, without knowing the right word for it.
- **About to change something.** Wants to know who depends on it and which tests cover it.
- **Reviewer or lead.** Looks for cycles, the most used definitions and the files that change most.
- **Visitor of the site.** Should see within a minute that an answer is a place in the source, not a paragraph from a language model.

## The idea

*A map with one scale from the whole to a line.* A repository is a galaxy, a folder is a cluster, a file is a star with its definitions in orbit, and a definition opens as source. Each step has an address, written as a trail: `redash › redash/ › execution.py › enqueue_query:104`. Site and app end every statement with such an address.

**Certainty is a line style.** The same three strokes mean the same thing everywhere: under a name in the editor, between two points, in a legend.

| Line | Level | Meaning |
|---|---|---|
| solid | exact | The definition is visible from the reference |
| dashed | import | Followed through imports or types |
| dotted | name | A guess by name alone |

The logo is a pair of angle brackets around a star.

## Tokens

Defined in `frontend/styles/tokens.css`. The site imports that file.

| Role | Light | Dark |
|---|---|---|
| Page | `#EAEFF6` | `#080C14` |
| Editor, panel | `#FFFFFF` `#F6F8FC` | `#0E1420` `#131C2A` |
| Text, second text | `#0F1B2D` `#48586F` | `#E7EDF7` `#A3B2C9` |
| Action, link, what a thing needs | `#1B5CC0` | `#61A8FF` |
| Here, and who needs it | `#805200` | `#F5C573` |
| Classes, tests | `#0A6E5E` | `#5DDFCA` |

- **Type:** Geist for the program, JetBrains Mono for everything that comes from the repository. A reader can tell the two apart.
- **Shape:** rules and columns instead of cards, corners of 5 px, 44 px targets on touch screens.
- **Motion:** 140 ms for controls, 220 ms for the interface, 320 ms for panels and for a page that arrives. Movement in space has to say something: where a file is, how far a change goes, which reference holds. The camera of the site follows the scroll position and never captures it. Reduced motion shows stills.

## Space

`frontend/lib/space` draws every 3D picture of the app, and the site uses the same code. It is written directly on three.js. There are no model files.

| File | Draws |
|---|---|
| `sky.ts` | The galaxy: files, folders and references |
| `wave.ts` | The reach of a change, in water |
| `stars.ts`, `lines.ts` | Points of light with a lit side; curved lines in the three strokes, with a slow pulse |
| `stage.ts` | The loop: it stops out of sight and at rest, and lowers the resolution if frames take too long |
| `flat.ts` | The galaxy on a plain canvas, for a browser without WebGL |

**Height means something.** The more files need a file, the higher it stands above the ring of its folder. A thin stalk leads down to its place. Colour says the same, and size is lines of code.

**The page stays in charge.** The galaxy turns by itself until it is touched. Dragging turns it, pointing at a file shows its ties, and the wheel zooms only with Ctrl or a pinch, so the page can still be scrolled over it. On a touch screen the first tap shows a file and the second opens it. Turning on and off, zoom and reset are buttons. Beside the large galaxy, a list of folders leads to the twelve most connected files of each, also from the keyboard.

## Site

| Page | Content |
|---|---|
| `/` | One repository from galaxy to source line in seven steps, recorded questions, Flask to walk through, 144 judged references, the reach of a change |
| `/accuracy` | All measurements, read from `eval/results` when the site is built |
| `/docs` | Installation |

![The site](images/site.png)

**The galaxy is Redash.** Every point is one of its 970 files and every line is a reference that CodeAtlas found. At the start the files are scattered, then each one finds its folder. The function, its users and the code at the end of the journey are real too. `site/scripts/data.py` records them.

**The answers are recorded.** Nothing on the site is computed by a server. A typed question finds the nearest recorded one and says so, or says that there is none. The files it cites light up in the galaxy and are joined by a line, so each answer has a shape of its own. Opening a citation brings the camera to that file.

**A name opens into its definition.** In the walk through Flask, the new page comes out of the name that was chosen and lies on top of the last ones. The edges of up to three earlier pages stay visible, and the whole way is listed beside them.

**The app comes apart along its own panels.** One picture of the editor is cut where the interface is divided. The parts float at different depths, each with a caption, and scrolling brings them together. The picture is `site/public/app.webp`. If it is replaced, the cuts in `site/components/apart.tsx` have to match the new one.

**The mistakes are drawn.** Each of the 144 judged references is a string between two bars. When they come into view they are tightened from left to right. The right ones hold and can be plucked, the wrong ones have snapped. Each one can be opened, also with the arrow keys. The text says that an AI agent was the judge.

**A change falls into water.** The reach of a change is the picture from the app, with five recorded examples from Redash.

The scenes load after the text. Without WebGL or without a graphics card a still image takes the place of the journey, the strings become plain lines, the water becomes rings seen from above, and the galaxy of the answers is drawn flat.

## App

| Group | Pages |
|---|---|
| Of one repository | Overview, Code, Architecture, Search, Ask, Dependencies, Functions, Change impact, Documentation, History |
| Of the program | Repositories, Add a repository, Integrations, Settings |

`Cmd K` opens a search over files, definitions and pages. `G` and a letter jumps to a page. Every view has its own URL.

![The overview of a repository](images/overview.png)

**The editor is the centre.** Tree, tabs, a second editor beside the first, and one side panel for the outline, links, questions and the syntax tree. Each name that was resolved is a link, and each definition says how often it is used.

![The code editor](images/code.png)

**Two maps for two questions.** Folders and arrows show how the parts depend on each other. The galaxy shows every file, how much the others need it, and where an answer is. The folder map can also be read as a table.

![The galaxy](images/galaxy.png)

**An answer is a list of places.** Each statement has its line, and the cited files are joined to a constellation in the galaxy. The page says whether the answer was composed locally or by Claude.

![An answer](images/ask.png)

**Reach is drawn as distance.** The change falls into still water, and the wave lifts one ring of files after the other. Files that need the changed one directly are on the first ring, the next step on the second. A step with many files gets a wider ring, and "Again" lets the change fall once more. Tests have a different mark, because they are to be run, not repaired.

![The reach of a change](images/impact.png)

**The matrix finds what runs against the grain.** Folders are ordered so that needs point one way. What is left below the diagonal closes a cycle.

![The dependency matrix](images/dependencies.png)

**Each repository has its own shape.** The list of repositories shows a small galaxy in each row, made of its most needed files, up to 700. It turns while the pointer is on the row.

**Nothing is hidden about gaps.** Calls that could not be resolved are counted, undocumented code is listed as such, and guesses by name can be switched off.

## Narrow screens

Below 1700 px two editors stand one above the other. On a tablet the side panel lies over the code. On a phone the navigation moves into a drawer, tables drop columns that the detail repeats, and the matrix scrolls inside its frame. On the site, the text moves below the scene, and fewer labels are shown.

## Checks

`npm run check` in `frontend/` needs a running server with Flask. It opens 32 views at 11 sizes, applies the WCAG 2.2 AA rules of axe in both themes and carries out 19 tasks. `npm run check` in `site/` does the same for its three pages. Neither replaces a test with a screen reader, which has not been done. Only Chromium was used.
