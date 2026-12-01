# Skills on demand

Since 4.0 AEL installs only the loop skill, its reviewer agents and the two generators on each host. Every other skill it ships stays in the package, so it costs no context in sessions that do not need it. An agent loads one when the work calls for it.

## Commands (for agents)

| Command | What it does |
|---|---|
| `ai-engineering-loop skills list [--json]` | name, pack, one-line description and triggers of every servable skill |
| `ai-engineering-loop skills find --paths <files> --task "<task>" [--adapter <type>] [--json]` | up to 3 matches, ranked, each with its reasons and the `show` command |
| `ai-engineering-loop skills show <name> [--file <ref>] [--section <heading>]` | prints the skill text; `--file` for a reference the skill lists |

All three are read-only: nothing is installed or written, so no approval is needed.

## How a match is found

Triggers are data in `adapters/skills-catalog.json`, not a model's guess:

- **adapter**: the project's `adapter_type` (`dot` → `task-impact-inquiry`), scored highest;
- **paths**: globs the Run's files match (`**/*.tsx` → `emil-design-eng`, `**/*.swift` → `write-swift`, `**/migrations/**` → `backend-development`);
- **task words**: whole words in the task text (`animation`, `toast`, `design doc`).

A cheap model is told which skill fits; a strong model can call `skills find` itself.

## Installing anyway

`sync-hosts --pack design|backend|spec|quality` installs a pack as host skills (for example to keep the `/ael-spec` slash command). The choice is saved and kept. Upgrading from 3.x removes the former default skills (`quality`, `spec`) only when AEL wrote them and nobody edited them.
