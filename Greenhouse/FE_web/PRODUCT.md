# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
React 19, Vite, TypeScript, Three.js. Served by the project's own server on the local network.

## Users
Students of CSE3069 and their instructor, standing next to the shared "Farm House" greenhouse board: one person at a laptop (often projected in class), others on their phones on the same hotspot. Their job: see what the greenhouse measures, switch the pump and the ceiling light, set up automation, and be able to explain why something happened.

## Product Purpose
Monitor and control the greenhouse from any browser on the network. Success: nobody is ever wrong about whether data is fresh, whether a command was really carried out, or who or what caused it.

## Positioning
Only confirmed state is ever shown as true. Every command is followed until the greenhouse itself answers; every automatic decision can be read back with the reading and the limit behind it.

## Operating Context
Course labs TH05–TH09 and the final demo: disconnecting the board, stale data, refused commands, late answers, replayed readings, restarts.

## Capabilities and Constraints
Wire formats in `../Plan/CONTRACT.md`, terms in `../Plan/GLOSSARY.md`. Vietnamese UI, Vietnam time. Pump power is off or 60–100 %. Fan and heater do not exist. Works offline on the LAN: no fonts, scripts or images from the internet.

## Product Principles
1. Confirmed beats requested: never show a wish as a fact.
2. Every refusal says why and what to do next, in Vietnamese.
3. Missing data is a gap, never a zero.
4. Stop must always be one tap away.

## Accessibility & Inclusion
WCAG 2.2 AA. Meaning never by colour alone.
