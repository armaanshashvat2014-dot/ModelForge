# ModelForge by Project VAAR

A beginner-friendly browser-based 3D modelling studio.

## Run locally
Open `index.html` in a modern browser, or serve the folder with a local static web server. The 3D editor loads Three.js modules from jsDelivr, so the editor needs an internet connection.

## Pages
- `index.html` — product home page
- `editor.html` — interactive 3D workspace
- `tutorial.html` — guided beginner tutorial
- `projects.html` — locally saved projects
- `help.html` — plain-language tool guide
- `settings.html` — units and local-data settings

## Current capabilities
- Add cube, sphere, cylinder, cone and ring shapes
- Orbit, zoom and pan the 3D view
- Select objects and move, rotate or resize them with transform controls
- Set approximate width, height and depth
- Save projects in browser local storage
- Export scene geometry as STL

## Important limitations
This is the first functional foundation, not yet a full parametric CAD system. Sketch constraints, solid-history editing, fillets/chamfers, assemblies, STEP export, cloud sync and AI assistance are not implemented yet. Saved projects are local to the browser/device. STL export is a mesh export, not a certified manufacturing workflow.

## Technology
Vanilla HTML/CSS/JavaScript, Three.js, Three.js OrbitControls, TransformControls and STLExporter.
