import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const host = document.getElementById('viewport');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x101722);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
camera.position.set(85, 75, 100);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x101722, 1);
host.appendChild(renderer.domElement);

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.target.set(0, 10, 0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x26334a, 2));
const light = new THREE.DirectionalLight(0xffffff, 2.5);
light.position.set(60, 90, 70);
scene.add(light);
const grid = new THREE.GridHelper(200, 40, 0x52617a, 0x283449);
scene.add(grid);
scene.add(new THREE.AxesHelper(28));

const transform = new TransformControls(camera, renderer.domElement);
scene.add(transform.getHelper());
transform.addEventListener('dragging-changed', e => orbit.enabled = !e.value);
transform.addEventListener('objectChange', updateFields);
const objects = [];
let selected = null;
let history = [];

function resize() {
  const width = Math.max(host.clientWidth, 320);
  const height = Math.max(host.clientHeight, 300);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}
new ResizeObserver(resize).observe(host);
window.addEventListener('resize', resize);
requestAnimationFrame(resize);

function animate() {
  requestAnimationFrame(animate);
  orbit.update();
  renderer.render(scene, camera);
}
animate();

function say(message) {
  const el = document.getElementById('message');
  if (el) el.textContent = message;
}
function makeGeometry(type) {
  switch (type) {
    case 'box': return new THREE.BoxGeometry(20, 20, 20);
    case 'sphere': return new THREE.SphereGeometry(10, 32, 24);
    case 'cylinder': return new THREE.CylinderGeometry(10, 10, 20, 40);
    case 'cone': return new THREE.ConeGeometry(11, 22, 40);
    case 'torus': return new THREE.TorusGeometry(9, 3, 16, 48);
    default: return new THREE.BoxGeometry(20, 20, 20);
  }
}
function geometryTypeFromSaved(type) {
  if (type?.includes('Sphere')) return 'sphere';
  if (type?.includes('Cylinder')) return 'cylinder';
  if (type?.includes('Cone')) return 'cone';
  if (type?.includes('Torus')) return 'torus';
  return 'box';
}
function addShape(type, saved = null) {
  const mesh = new THREE.Mesh(makeGeometry(type), new THREE.MeshStandardMaterial({
    color: saved?.color ?? 0x7895ff, metalness: 0.18, roughness: 0.38
  }));
  mesh.position.set((objects.length % 3) * 27, type === 'box' || type === 'cylinder' ? 10 : 11, Math.floor(objects.length / 3) * 27);
  mesh.name = saved?.name || type[0].toUpperCase() + type.slice(1) + ' ' + (objects.length + 1);
  if (saved) {
    if (saved.position) mesh.position.fromArray(saved.position);
    if (saved.rotation) mesh.rotation.fromArray(saved.rotation);
    if (saved.scale) mesh.scale.fromArray(saved.scale);
  }
  scene.add(mesh);
  objects.push(mesh);
  select(mesh);
  renderList();
  if (!saved) { saveHistory(); say(mesh.name + ' added.'); }
  return mesh;
}
function select(mesh) {
  selected = mesh;
  if (mesh) transform.attach(mesh); else transform.detach();
  updateFields();
  renderList();
}
function renderList() {
  const list = document.getElementById('objectList');
  list.replaceChildren();
  if (!objects.length) {
    list.innerHTML = '<p class="empty-note">No shapes yet. Add one from the left to get started.</p>';
    return;
  }
  objects.forEach(mesh => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'object-row' + (mesh === selected ? ' active' : '');
    row.innerHTML = '<span>◇</span>';
    const label = document.createElement('span');
    label.textContent = mesh.name;
    row.replaceChildren(label, document.createTextNode('›'));
    row.onclick = () => select(mesh);
    list.appendChild(row);
  });
}
function updateFields() {
  if (!selected) return;
  document.getElementById('objectName').value = selected.name;
  const size = new THREE.Box3().setFromObject(selected).getSize(new THREE.Vector3());
  ['X', 'Y', 'Z'].forEach((axis, i) => {
    document.getElementById('dim' + axis).value = size.getComponent(i).toFixed(1);
  });
  renderList();
}
function saveHistory() {
  history.push(objects.map(o => ({
    name: o.name, position: o.position.toArray(), rotation: o.rotation.toArray(),
    scale: o.scale.toArray(), geometry: o.geometry.type
  })));
  if (history.length > 30) history.shift();
}
document.querySelectorAll('[data-shape]').forEach(button => button.addEventListener('click', () => addShape(button.dataset.shape)));
document.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
  transform.setMode(button.dataset.mode);
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('button-primary', b === button));
  say(button.textContent + ' tool selected.');
}));
document.getElementById('applySize').onclick = () => {
  if (!selected) return say('Select a shape first.');
  const target = ['X', 'Y', 'Z'].map(axis => Math.max(0.1, Number(document.getElementById('dim' + axis).value) || 1));
  const current = new THREE.Box3().setFromObject(selected).getSize(new THREE.Vector3());
  selected.scale.set(
    selected.scale.x * target[0] / (current.x || 1),
    selected.scale.y * target[1] / (current.y || 1),
    selected.scale.z * target[2] / (current.z || 1)
  );
  selected.updateMatrixWorld();
  updateFields();
  saveHistory();
  say('Size updated.');
};
document.getElementById('objectName').onchange = event => {
  if (selected) { selected.name = event.target.value.trim() || 'Shape'; renderList(); }
};
document.getElementById('deleteBtn').onclick = () => {
  if (!selected) return;
  scene.remove(selected);
  objects.splice(objects.indexOf(selected), 1);
  select(null);
  renderList();
  saveHistory();
  say('Shape deleted.');
};
document.getElementById('gridToggle').onclick = () => grid.visible = !grid.visible;
document.getElementById('homeView').onclick = () => {
  camera.position.set(85, 75, 100);
  orbit.target.set(0, 10, 0);
  orbit.update();
};
document.getElementById('undoBtn').onclick = () => say('Undo history is being expanded in a future update.');
function projectData() {
  return {
    name: document.querySelector('.page-title').textContent,
    updated: new Date().toISOString(),
    objects: objects.map(o => ({
      name: o.name, geometry: o.geometry.type, position: o.position.toArray(),
      rotation: o.rotation.toArray(), scale: o.scale.toArray(), color: o.material.color.getHex()
    }))
  };
}
function saveProject() {
  const data = projectData();
  const all = JSON.parse(localStorage.getItem('mf-projects') || '[]');
  const index = all.findIndex(p => p.name === data.name);
  if (index >= 0) all[index] = data; else all.push(data);
  localStorage.setItem('mf-projects', JSON.stringify(all));
  localStorage.setItem('mf-current', JSON.stringify(data));
  say('Project saved on this device.');
}
document.getElementById('saveBtn').onclick = saveProject;
document.getElementById('exportBtn').onclick = () => {
  if (!objects.length) return say('Add a shape before exporting.');
  const exporter = new STLExporter();
  const group = new THREE.Group();
  objects.forEach(o => {
    const copy = o.clone();
    copy.updateMatrix();
    group.add(copy);
  });
  const output = exporter.parse(group);
  const blob = new Blob([output], { type: 'model/stl' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = 'modelforge-model.stl'; link.click();
  URL.revokeObjectURL(url);
  say('STL file exported.');
};
renderer.domElement.addEventListener('pointerdown', event => {
  if (transform.dragging) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const pointer = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(objects, false);
  if (hits.length) select(hits[0].object);
});
const current = JSON.parse(localStorage.getItem('mf-current') || 'null');
if (current?.objects?.length) {
  current.objects.forEach(saved => addShape(geometryTypeFromSaved(saved.geometry), saved));
  renderList();
} else {
  // Put a visible starter cube in the scene so the workspace is never an empty canvas.
  addShape('box');
  say('Starter cube ready. Add more shapes from the left panel.');
}
saveHistory();

// Slide-out tutorial drawer, with progress saved locally.
const drawer = document.getElementById('tutorialDrawer');
const backdrop = document.getElementById('tutorialBackdrop');
const checks = [...document.querySelectorAll('.drawer-step')];
function updateTutorialProgress() {
  const complete = checks.filter(check => check.checked).length;
  document.getElementById('drawerProgress').style.width = (complete / checks.length * 100) + '%';
  document.getElementById('drawerProgressText').textContent = complete + ' of ' + checks.length + ' complete';
  localStorage.setItem('mf-drawer-tutorial', JSON.stringify(checks.map(check => check.checked)));
}
function setTutorialOpen(open) {
  drawer.classList.toggle('open', open);
  backdrop.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
}
const progress = JSON.parse(localStorage.getItem('mf-drawer-tutorial') || '[]');
checks.forEach((check, i) => { check.checked = !!progress[i]; check.addEventListener('change', updateTutorialProgress); });
document.getElementById('openTutorial').onclick = () => setTutorialOpen(true);
document.getElementById('closeTutorial').onclick = () => setTutorialOpen(false);
backdrop.onclick = () => setTutorialOpen(false);
document.getElementById('resetDrawerTutorial').onclick = () => { checks.forEach(check => check.checked = false); updateTutorialProgress(); };
updateTutorialProgress();
