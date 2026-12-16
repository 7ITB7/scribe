# Scribe

Phone photo gauge for sheet metal parts: bend angles, inside radii, hole sizes and lengths, with a pass/out call against your tolerance.

Live at https://7itb7.github.io/scribe/ · the old version is at `classic.html`.

## What's in it
- **One tap angle**: tap near a bend and Scribe finds both flange edges.
- **Square up**: tap the four corners of a sheet of paper or a card under the part to remove phone tilt and set the scale in one go.
- **Trust meter**: every reading carries its photo uncertainty. PASS and OUT are only called when the reading clears the limit by more than that; otherwise it says CHECK (use a real gauge).
- **Job mode**: build a check list for a part (typed in, or read from a photo of the print by AI), walk through each check, then print a report or save a CSV.
- **Springback planner**: a physics first guess for the brake angle and form radius, which learns from the bends you log.
- **Defect Doctor (AI)**: a second look at a formed part photo for cracks, wrinkles, orange peel and similar, with likely causes for brake, hydroform or rolls.

## AI
AI runs on your own OpenRouter key (More tab). There's a monthly spending cap, and answers are cached on the phone so repeats are free. Everything except Read the print and Defect Doctor works with no key.

Don't send export-controlled (ITAR/EAR) or proprietary prints to the AI.

## Files
Static site, no build. `index.html`, `app.css`, `geo.js` (math), `app.js` (gauge), `ai.js` (OpenRouter), `job.js` (jobs). Data stays in the browser's localStorage.
