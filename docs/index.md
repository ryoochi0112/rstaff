# rstaff: memory, security and human gates

## In ten-year-old words

Imagine a helper who fixes things in your computer code.
rstaff does not do the fixing itself.
It gives the helper a notebook, a few safety rules, and a second friend who checks the work.

- **The notebook (memory).** It records how to test, run and ship each project. The helper reads it at the start of every session.
- **The safety rules (security hooks).** They stop known shortcut commands. They stop known secret keys from being written or sent.
- **The second friend (human gates).** A fresh reviewer checks every change. The helper never approves its own work. You decide every merge, deploy and publish.

## Who does the engineering

Two other plugins do the engineering work.

- `pstack` drives a task. You start it by typing `/pstack:poteto-mode`.
- `superpowers` supplies test-first development and debugging discipline.

rstaff sets the limits for them. The limits are in `plugins/rstaff-engineer/rules/pstack-precedence.md`.

## What it is not

- **Not an autonomous runner.** Since 0.14.0 rstaff ships no engineering loop, no headless runner and no completion gate.
- **Not a security boundary.** It blocks honest mistakes but does not stop deliberate evasion. Read more in [SECURITY.md](https://github.com/ryoochi0112/rstaff/blob/main/SECURITY.md).

## Where to go next

- Read the [README](https://github.com/ryoochi0112/rstaff#readme) for installation steps and quick starts.
- View the [SECURITY.md](https://github.com/ryoochi0112/rstaff/blob/main/SECURITY.md) to understand the hooks.
- Learn what a delegated run costs in [AUTONOMY.md](AUTONOMY.md).
- See the map of components in [ARCHITECTURE.md](ARCHITECTURE.md).
