---
id: user-hands
title: What no harness can do goes to the user
tags: handoff, manual, hardware
triggers: pen, pressure, tablet, real monitor, present to a monitor, hardware, switch, phone, by hand, feel, vpn, signed in, real device
source: doc test-procedures (umber session, 2026-12-08); godotwebgpu feedback_stack_hardware_runs
---
## Use when

Real pen pressure, presenting to a real monitor, anything judged by hand, real hardware (a console, a phone), anything behind the user's own sign-in or VPN.

## Steps

1. Post a `steps` hand-off, one `! command|what you should see` per step: `pb ask --kind steps --title "..." --step "! cmd|what you should see"`.
2. Stack every independent question into one run, plus the follow-ups for each likely outcome: setting up is the hassle, long runs are fine (the user, 2026-12-05).
3. Say how long it takes.

## Traps

- Do not ask the user to run something a hidden display or a headless browser could do.
- Do not post one question per run.

## Brief

Anything a harness cannot do (real pen, real monitor, hardware, the user's sign-ins) is a `steps` hand-off with `! command|what you should see` per step. Stack all independent questions into one run.
