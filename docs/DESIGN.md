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
- **Motion:** 140 ms for controls, 220 ms for the interface, 320 ms for panels. The camera of the site follows the scroll position and never captures it. Reduced motion shows stills.

## Site

| Page | Content |
|---|---|
| `/` | One repository from galaxy to source line in seven steps, recorded questions, Flask to walk through, 144 judged references, the reach of a change |
| `/accuracy` | All measurements, read from `eval/results` when the site is built |
| `/docs` | Installation |

![The site](images/site.png)

**The galaxy is Redash.** Every point is one of its 970 files and every line is a reference that CodeAtlas found. The function, its users and the code at the end of the journey are real too. `site/scripts/data.py` records them.

**The answers are recorded.** Nothing on the site is computed by a server. A typed question finds the nearest recorded one and says so, or says that there is none.

**The mistakes are drawn.** Each of the 144 judged references is one line, and wrong ones are visible and can be opened. The text says that an AI agent was the judge.

The scene loads after the text, pauses when hidden, and lowers its resolution if frames take too long. Without WebGL a still image takes its place. There are no model files.

## App

| Group | Pages |
|---|---|
| Of one repository | Overview, Code, Architecture, Search, Ask, Dependencies, Functions, Change impact, Documentation, History |
| Of the program | Repositories, Add a repository, Integrations, Settings |

`Cmd K` opens a search over files, definitions and pages. `G` and a letter jumps to a page. Every view has its own URL.

![The overview of a repository](images/overview.png)

**The editor is the centre.** Tree, tabs, a second editor beside the first, and one side panel for the outline, links, questions and the syntax tree. Each name that was resolved is a link, and each definition says how often it is used.

![The code editor](images/code.png)

**Two maps for two questions.** Folders and arrows show how the parts depend on each other. The galaxy shows every file, and where an answer or a change is. Both have a list beside them.

![The galaxy](images/galaxy.png)

**An answer is a list of places.** Each statement has its line, and the cited files light up in the galaxy. The page says whether the answer was composed locally or by Claude.

![An answer](images/ask.png)

**Reach is drawn as distance.** Files that need the changed one directly are on the first ring, the next step on the second. Tests have a different mark, because they are to be run, not repaired.

![The reach of a change](images/impact.png)

**The matrix finds what runs against the grain.** Folders are ordered so that needs point one way. What is left below the diagonal closes a cycle.

![The dependency matrix](images/dependencies.png)

**Nothing is hidden about gaps.** Calls that could not be resolved are counted, undocumented code is listed as such, and guesses by name can be switched off.

## Narrow screens

Below 1700 px two editors stand one above the other. On a tablet the side panel lies over the code. On a phone the navigation moves into a drawer, tables drop columns that the detail repeats, and the matrix scrolls inside its frame. On the site, the text moves below the scene, and fewer labels are shown.

## Checks

`npm run check` in `frontend/` needs a running server with Flask. It opens 32 views at 11 sizes, applies the WCAG 2.2 AA rules of axe in both themes and carries out 19 tasks. `npm run check` in `site/` does the same for its three pages. Neither replaces a test with a screen reader, which has not been done. Only Chromium was used.
