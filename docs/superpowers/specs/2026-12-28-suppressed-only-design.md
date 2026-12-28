# Suppressed only switch and Part rules layout (approved by the user, 2026-12-28)

- **Goal:** a third optimizer switch that returns only suppressed builds, and a layout that holds three switches.
- **Rule:** with `suppressed: true`, every returned build mounts a suppressor muzzle or an integrally suppressed barrel. If kept slots, the budget or a limit rule that out, there is no build. Off by default.
- **What counts:** parts that shorten the distance a shot is heard at (`ShotDistance`, `Mult_C` below 1) in the request's mode. In the client that is exactly the 27 parts named as suppressors; no hand-written list (`isSuppressor`, `tools/optimizer_mounts.mjs`).
- **Exact search:** one row in the mount model (`tools/scip_mount_model.mjs`); the Rust solver is unchanged.
- **Coordinate passes:** an unsuppressed build counts as a violation, and a suppressor is fitted before anything else is bought.
- **No suppressor fits** (AS Val, VSS, Marlin, Compound Bow): the builder does not send the rule, and the info card says so.
- **Layout:** a Part rules group with one line per switch: name, info button with the affected parts, switch.

Considered and not picked (user): banning only the other muzzles, which could leave the muzzle empty; printed help under each switch, which is taller; three buttons in a row, which is cramped on a phone.
