# Gang Sempit Downhill

First-person downhill skateboarding for portrait phones (Three.js, ES modules, no build step).

## Run
    python3 -m http.server 8000      # then open http://<your-computer-ip>:8000 on the phone
Opening index.html straight from disk will not work (ES modules). Three.js r160 loads from jsDelivr.

## Controls
Hold left/right: steer. Two fingers up: jump. One finger up: push. Two fingers down (hold): powerslide brake.
Double-tap: a second ollie, in the air only.
In the air: up = grab, down = flip, left = shove-it, right = body varial, two-finger double-tap = late tweak.
Desktop: arrows, Space, A/D/E.

## URL options
`?debug` `?slowmo=0` `?lod=high|low|auto` `?seed=123`  (the first three are also in the pause menu)

## Audio hooks
    window.onEvent = (type, data) => {};   // jump land push brake trickStart trickLand bail scrape
The same events fire as `skate` CustomEvents on window.

## Files
- src/track.js   seeded spline, rooms, kickers, obstacles
- src/sim.js     speed, jumps, slow motion, tricks, collisions, camera curves
- src/input.js   multi-touch state machine
- src/world.js   road ribbons and instanced alley, houses, interiors
- src/rider.js   board (your GLB, re-textured), shoes, legs
- src/textures.js, scenery.js, post.js, main.js
- assets/board-glb.js   your skateboard.glb as base64

## Choices made where the spec left room
- Wider stance (16%) and a 15% larger rig than the GLB, so the wheels read on a phone.
- Camera pitch is the spec curve plus half the road slope, so the horizon stays in view.
- Soft shadow map plus ambient, sky and image-based light. Shadows switch off if FPS stays below 45.
- Quarter-res bloom and sun rays, then a full-res grade (DPR capped at 1.5, lowered if FPS < 45).
  Draw calls with shadows and bloom are likely above the 80 target.
- The brake is a powerslide: the board turns about 90 degrees and comes back on release.
- Occasional kicker slabs provide natural air; curb drops and pothole edges are not included.
