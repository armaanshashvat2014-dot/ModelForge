import * as THREE from 'three';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';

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
scene.add(transform);
transform.addEventListener('dragging-changed', e => orbit.enabled = !e.value);
transform.addEventListener('objectChange', updateFields);
transform.addEventListener('mouseUp', () => { if (selected) recordFeature('Transform object'); });
const selectedObjects = [];
let faceMode = false;
let selectedFace = null;
let measureMode = false;
let measurePoints = [];
let measureMarkers = [];
const featureLog = [];
function recordFeature(label) {
  featureLog.unshift({ label, time: new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) });
  const list = document.getElementById('featureTimeline');
  if (list) list.innerHTML = featureLog.slice(0, 12).map(item => `<li><span>${item.label}</span><small>${item.time}</small></li>`).join('');
}
// Save the pre-drag model so each completed gizmo edit can be undone.
const objects = [];
let selected = null;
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
// Store the real vertex data, so edited, rounded and extruded shapes reopen correctly.
function packGeometry(geometry) {
  const plain = new THREE.BufferGeometry().copy(geometry);
  delete plain.parameters;
  plain.uuid = geometry.uuid;
  return plain.toJSON();
}
function restoreGeometry(json, type) {
  try {
    if (json.data) return new THREE.BufferGeometryLoader().parse(json);
    // Projects saved by the earlier version only contain the shape's settings.
    return THREE[json.type].fromJSON(json);
  } catch (error) {
    console.warn('Could not restore a shape exactly', error);
    return makeGeometry(type);
  }
}
function addShape(type, saved = null) {
  const restoredGeometry = saved?.geometryData ? restoreGeometry(saved.geometryData, type) : makeGeometry(type);
  const mesh = new THREE.Mesh(restoredGeometry, new THREE.MeshStandardMaterial({
    color: saved?.color ?? 0x7895ff, metalness: 0.18, roughness: 0.38
  }));
  mesh.position.set((objects.length % 3) * 27, type === 'box' || type === 'cylinder' ? 10 : 11, Math.floor(objects.length / 3) * 27);
  mesh.name = saved?.name || type[0].toUpperCase() + type.slice(1) + ' ' + (objects.length + 1);
  if (saved?.userData) mesh.userData = saved.userData;
  mesh.userData.primitiveType = mesh.userData.primitiveType || type;
  if (saved) {
    if (saved.position) mesh.position.fromArray(saved.position);
    if (saved.rotation) mesh.rotation.fromArray(saved.rotation);
    if (saved.scale) mesh.scale.fromArray(saved.scale);
  }
  scene.add(mesh);
  objects.push(mesh);
  select(mesh);
  recordFeature('Add ' + type);
  renderList();
  if (!saved) { say(mesh.name + ' added.'); }
  return mesh;
}
function select(mesh, additive = false) {
  if (additive && mesh) {
    const index = selectedObjects.indexOf(mesh);
    if (index >= 0) selectedObjects.splice(index, 1); else selectedObjects.push(mesh);
    selected = mesh;
  } else {
    selected = mesh;
    selectedObjects.length = 0;
    if (mesh) selectedObjects.push(mesh);
  }
  if (mesh) transform.attach(mesh); else transform.detach();
  updateFields();
  renderList();
}
function renderList() {
  const list = document.getElementById('objectList');
  list.replaceChildren();
  const status = document.getElementById('selectionStatus');
  if (status) status.textContent = selectedObjects.length + (selectedObjects.length === 1 ? ' object' : ' objects');
  if (!objects.length) {
    list.innerHTML = '<p class="empty-note">No shapes yet. Add one from the left to get started.</p>';
    return;
  }
  objects.forEach(mesh => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'object-row' + (selectedObjects.includes(mesh) ? ' active' : '');
    row.innerHTML = '<span>◇</span>';
    const label = document.createElement('span');
    label.textContent = mesh.name;
    row.replaceChildren(label, document.createTextNode('›'));
    row.onclick = event => select(mesh, event.ctrlKey || event.metaKey);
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
  recordFeature('Resize object');
  say('Size updated.');
};
document.getElementById('objectName').onchange = event => { if (selected) { selected.name = event.target.value.trim() || 'Shape'; renderList(); recordFeature('Rename object'); } };
document.getElementById('deleteBtn').onclick = () => {
  if (!selected) return;
  scene.remove(selected);
  objects.splice(objects.indexOf(selected), 1);
  selectedObjects.splice(0, selectedObjects.length);
  select(null);
  recordFeature('Delete object');
  renderList();
  say('Shape deleted.');
};
document.getElementById('gridToggle').onclick = () => grid.visible = !grid.visible;
document.getElementById('homeView').onclick = () => {
  camera.position.set(85, 75, 100);
  orbit.target.set(0, 10, 0);
  orbit.update();
};
function projectData() {
  return {
    name: document.querySelector('.page-title').textContent,
    updated: new Date().toISOString(),
    objects: objects.map(o => ({
      name: o.name, geometry: o.geometry.type, geometryData: packGeometry(o.geometry), userData: o.userData, position: o.position.toArray(),
      rotation: o.rotation.toArray(), scale: o.scale.toArray(), color: [o.material].flat()[0].color.getHex()
    }))
  };
}
const projectTitle = document.querySelector('.page-title');
function renameProject() {
  const name = prompt('Name your project:', projectTitle.textContent === 'Untitled design' ? '' : projectTitle.textContent)?.trim();
  if (!name) return false;
  const taken = JSON.parse(localStorage.getItem('mf-projects') || '[]').some(p => p.name === name);
  if (taken && name !== projectTitle.textContent && !confirm('A project called "' + name + '" already exists. Saving will replace it. Continue?')) return false;
  projectTitle.textContent = name;
  return true;
}
projectTitle.onclick = () => { if (renameProject()) say('Name changed. Press Save to keep it.'); };
function saveProject() {
  if (projectTitle.textContent === 'Untitled design' && !renameProject()) return say('Not saved. Give your project a name first.');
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

let vertexMode = false;
let vertexHandles = [];
let activeVertexHandle = null;
let sketchMode = false;
let sketchPoints = [];
let sketchLine = null;
let sketchDots = [];

function clearVertexHandles() {
  vertexHandles.forEach(handle => scene.remove(handle));
  vertexHandles = [];
  activeVertexHandle = null;
}
function finishVertexEdit() {
  vertexMode = false;
  clearVertexHandles();
  if (selected) transform.attach(selected); else transform.detach();
  say('Vertex editing finished.');
}
function beginVertexEdit() {
  if (!selected) return say('Select a shape first.');
  if (selected.geometry.attributes.position.count > 150) {
    return say('This shape has too many vertices for direct editing. Try a cube or a custom sketch.');
  }
  clearVertexHandles();
  selected.geometry = mergeVertices(selected.geometry);
  selected.geometry.computeVertexNormals();
  selected.updateMatrixWorld(true);
  vertexMode = true;
  const positions = selected.geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const handle = new THREE.Mesh(
      new THREE.SphereGeometry(0.85, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0x55d6d0, depthTest: false })
    );
    handle.position.copy(selected.localToWorld(new THREE.Vector3().fromBufferAttribute(positions, i)));
    handle.renderOrder = 20;
    handle.userData.vertexIndex = i;
    scene.add(handle);
    vertexHandles.push(handle);
  }
  transform.detach();
  if (vertexHandles.length) {
    activeVertexHandle = vertexHandles[0];
    transform.attach(activeVertexHandle);
  }
  say('Vertex mode: select a turquoise point, then move it.');
}
transform.addEventListener('objectChange', () => {
  if (!vertexMode || !selected || !activeVertexHandle) return;
  const attr = selected.geometry.attributes.position;
  const local = selected.worldToLocal(activeVertexHandle.position.clone());
  attr.setXYZ(activeVertexHandle.userData.vertexIndex, local.x, local.y, local.z);
  attr.needsUpdate = true;
  selected.geometry.computeVertexNormals();
  selected.geometry.computeBoundingBox();
  selected.geometry.computeBoundingSphere();
});
function clearSketchPreview() {
  if (sketchLine) scene.remove(sketchLine);
  sketchLine = null;
  sketchDots.forEach(dot => scene.remove(dot));
  sketchDots = [];
}
function startSketch() {
  finishVertexEdit();
  sketchMode = true;
  orbit.enabled = false;
  sketchPoints = [];
  clearSketchPreview();
  transform.detach();
  say('2D sketch started. Click the grid to place outline points.');
}
function addSketchPoint(point) {
  sketchPoints.push(point.clone());
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 8), new THREE.MeshBasicMaterial({ color: 0x55d6d0 }));
  dot.position.copy(point);
  scene.add(dot);
  sketchDots.push(dot);
  if (sketchLine) scene.remove(sketchLine);
  const pts = sketchPoints.concat(sketchPoints.length > 2 ? [sketchPoints[0]] : []);
  sketchLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x91a5ff })
  );
  scene.add(sketchLine);
}
function finishSketch() {
  if (!sketchMode) return say('Start a 2D sketch first.');
  sketchMode = false;
  orbit.enabled = true;
  if (sketchPoints.length < 3) {
    clearSketchPreview();
    sketchPoints = [];
    orbit.enabled = true;
    transform.detach();
    return say('A sketch needs at least 3 points. Start again.');
  }
  const shape = new THREE.Shape();
  sketchPoints.forEach((point, index) => {
    const x = point.x, y = -point.z;
    if (index === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  });
  shape.closePath();
  const mesh = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    new THREE.MeshStandardMaterial({ color: 0x79a0ff, metalness: 0.12, roughness: 0.42, side: THREE.DoubleSide })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = '2D Sketch ' + (objects.length + 1);
  mesh.userData.sketchPoints = sketchPoints.map(p => [p.x, p.z]);
  mesh.userData.isSketch = true;
  scene.add(mesh);
  objects.push(mesh);
  clearSketchPreview();
  sketchPoints = [];
  select(mesh);
  say('2D sketch created. Set an extrusion depth and press Extrude.');
}
function extrudeSelectedSketch() {
  if (!selected?.userData.isSketch || !selected.userData.sketchPoints) {
    return say('Select a finished 2D sketch first.');
  }
  const depth = Math.max(0.1, Number(document.getElementById('extrudeDepth').value) || 20);
  const points = selected.userData.sketchPoints;
  const shape = new THREE.Shape();
  points.forEach(([x, z], index) => {
    if (index === 0) shape.moveTo(x, -z); else shape.lineTo(x, -z);
  });
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 });
  geometry.rotateX(-Math.PI / 2);
  selected.geometry.dispose();
  selected.geometry = geometry;
  selected.rotation.set(0, 0, 0);
  selected.userData.isSketch = false;
  selected.userData.extrudedSketch = true;
  selected.updateMatrixWorld(true);
  updateFields(); recordFeature('Extrude sketch');
  say('Sketch extruded into a 3D solid.');
}
function roundSelectedCorners() {
  if (!selected || (selected.userData.primitiveType !== 'box' && selected.geometry.type !== 'BoxGeometry')) {
    return say('Round corners currently works on cube shapes.');
  }
  const box = selected.geometry.boundingBox || new THREE.Box3().setFromBufferAttribute(selected.geometry.attributes.position);
  const size = box.getSize(new THREE.Vector3());
  const requested = Math.max(0.1, Number(document.getElementById('edgeRadius').value) || 1.5);
  const radius = Math.min(requested, size.x * 0.45, size.y * 0.45, size.z * 0.45);
  const rounded = new RoundedBoxGeometry(size.x, size.y, size.z, 5, radius);
  selected.geometry.dispose();
  selected.geometry = rounded;
  updateFields();
  recordFeature('Fillet edges');
  say('Cube corners rounded.');
}

function applySnapSettings() {
  const enabled = document.getElementById('snapToggle').checked;
  const step = Math.max(0.1, Number(document.getElementById('snapStep').value) || 1);
  transform.translationSnap = enabled ? step : null;
  transform.rotationSnap = enabled ? THREE.MathUtils.degToRad(step) : null;
  transform.scaleSnap = enabled ? step / 10 : null;
  say(enabled ? 'Transform snapping enabled.' : 'Transform snapping disabled.');
}
document.getElementById('snapToggle').addEventListener('change', applySnapSettings);
document.getElementById('snapStep').addEventListener('change', applySnapSettings);
document.querySelectorAll('[data-align]').forEach(button => button.addEventListener('click', () => {
  if (selectedObjects.length < 2) return say('Select at least two objects with Ctrl / ⌘ in the object list.');
  const axis = 'xyz'.indexOf(button.dataset.align);
  const reference = new THREE.Box3().setFromObject(selectedObjects[0]).getCenter(new THREE.Vector3()).getComponent(axis);
  selectedObjects.slice(1).forEach(object => {
    const center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
    object.position.setComponent(axis, object.position.getComponent(axis) + reference - center.getComponent(axis));
  });
  selectedObjects.forEach(object => object.updateMatrixWorld(true));
  updateFields(); recordFeature('Align objects · ' + button.dataset.align.toUpperCase());
  say('Objects aligned by center.');
}));
function performBoolean(kind) {
  if (selectedObjects.length !== 2) return say('Select exactly two objects with Ctrl / ⌘ in the object list.');
  const [a, b] = selectedObjects;
  try {
    a.updateMatrixWorld(true); b.updateMatrixWorld(true);
    const brushA = new Brush(a.geometry.clone(), a.material.clone());
    const brushB = new Brush(b.geometry.clone(), b.material.clone());
    brushA.position.copy(a.position); brushA.quaternion.copy(a.quaternion); brushA.scale.copy(a.scale); brushA.updateMatrixWorld(true);
    brushB.position.copy(b.position); brushB.quaternion.copy(b.quaternion); brushB.scale.copy(b.scale); brushB.updateMatrixWorld(true);
    const evaluator = new Evaluator();
    const operation = kind === 'union' ? ADDITION : kind === 'subtract' ? SUBTRACTION : INTERSECTION;
    const result = evaluator.evaluate(brushA, brushB, operation);
    if (!result.geometry?.attributes?.position?.count) throw new Error('The result is empty. Check that the objects overlap.');
    a.geometry.dispose(); a.geometry = result.geometry;
    a.position.set(0,0,0); a.rotation.set(0,0,0); a.scale.set(1,1,1);
    a.material = result.material || a.material;
    scene.remove(b); b.geometry.dispose();
    objects.splice(objects.indexOf(b), 1);
    selectedObjects.length = 0; selectedObjects.push(a); selected = a;
    transform.attach(a); updateFields(); renderList();
    recordFeature('Boolean ' + kind);
    say('Boolean ' + kind + ' completed.');
  } catch (error) { console.error(error); say('Boolean failed: ' + (error.message || 'unsupported geometry')); }
}
document.querySelectorAll('[data-boolean]').forEach(button => button.addEventListener('click', () => performBoolean(button.dataset.boolean)));
function applyChamfer() {
  if (!selected || (selected.userData.primitiveType !== 'box' && selected.geometry.type !== 'BoxGeometry')) return say('Chamfer currently supports a standard cube.');
  const box = selected.geometry.boundingBox || new THREE.Box3().setFromBufferAttribute(selected.geometry.attributes.position);
  const size = box.getSize(new THREE.Vector3());
  const requested = Math.max(0.1, Number(document.getElementById('edgeRadius').value) || 1.5);
  const bevel = Math.min(requested, size.x * .2, size.y * .2, size.z * .2);
  selected.geometry.dispose();
  selected.geometry = new RoundedBoxGeometry(size.x, size.y, size.z, 1, bevel);
  updateFields(); recordFeature('Chamfer edges'); say('Chamfer applied with flat bevels.');
}
document.getElementById('chamferBtn').onclick = applyChamfer;
document.getElementById('faceModeBtn').onclick = () => {
  faceMode = !faceMode; measureMode = false; selectedFace = null;
  document.getElementById('faceModeBtn').classList.toggle('selected', faceMode);
  say(faceMode ? 'Face selection active. Click a face on a model.' : 'Face selection disabled.');
};
document.getElementById('facePushBtn').onclick = () => {
  if (!selectedFace || selectedFace.object !== selected) return say('Select a face first.');
  const object = selectedFace.object;
  const wasIndexed = !!object.geometry.index;
  let geometry = wasIndexed ? object.geometry.toNonIndexed() : object.geometry.clone();
  const position = geometry.attributes.position;
  const faceStart = wasIndexed ? selectedFace.faceIndex * 3 : Math.floor(selectedFace.faceIndex / 2) * 6;
  const faceVertexCount = wasIndexed ? 3 : 6;
  if (faceStart + faceVertexCount > position.count) return say('This face cannot be edited.');
  const old = [];
  for (let i = 0; i < faceVertexCount; i++) old.push(new THREE.Vector3().fromBufferAttribute(position, faceStart + i));
  const unique = [];
  old.forEach(p => { if (!unique.some(q => q.distanceTo(p) < 1e-5)) unique.push(p); });
  const normal = selectedFace.normal.clone().normalize();
  const offset = Math.max(0.1, Number(document.getElementById('extrudeDepth').value) || 3);
  for (let i = 0; i < faceVertexCount; i++) position.setXYZ(faceStart + i, old[i].x + normal.x * offset, old[i].y + normal.y * offset, old[i].z + normal.z * offset);
  const center = unique.reduce((v,p)=>v.add(p),new THREE.Vector3()).multiplyScalar(1 / Math.max(unique.length,1));
  const u = new THREE.Vector3().crossVectors(normal, new THREE.Vector3(0,1,0));
  if (u.length() < .01) u.crossVectors(normal, new THREE.Vector3(1,0,0));
  u.normalize(); const v = new THREE.Vector3().crossVectors(normal,u).normalize();
  unique.sort((a,b)=>Math.atan2(a.clone().sub(center).dot(v),a.clone().sub(center).dot(u))-Math.atan2(b.clone().sub(center).dot(v),b.clone().sub(center).dot(u)));
  const extra=[];
  for(let i=0;i<unique.length;i++){
    const p=unique[i], q=unique[(i+1)%unique.length], pn=p.clone().addScaledVector(normal,offset), qn=q.clone().addScaledVector(normal,offset);
    extra.push(p.x,p.y,p.z,q.x,q.y,q.z,qn.x,qn.y,qn.z,p.x,p.y,p.z,qn.x,qn.y,qn.z,pn.x,pn.y,pn.z);
  }
  const merged = [...position.array, ...extra];
  const next = new THREE.BufferGeometry();
  next.setAttribute('position', new THREE.Float32BufferAttribute(merged,3));
  next.computeVertexNormals(); next.computeBoundingBox(); next.computeBoundingSphere();
  object.geometry.dispose(); object.geometry = next;
  selectedFace = null; updateFields(); recordFeature('Push / pull face'); say('Face pushed outward.');
};
document.getElementById('measureBtn').onclick = () => {
  measureMode = !measureMode; faceMode = false; measurePoints = [];
  measureMarkers.forEach(marker=>scene.remove(marker)); measureMarkers=[];
  document.getElementById('faceModeBtn').classList.remove('selected');
  document.getElementById('measureBtn').classList.toggle('selected',measureMode);
  say(measureMode ? 'Measure mode: click two points on the model.' : 'Measure mode disabled.');
};
function handleFaceOrMeasureHit(hit) {
  if (faceMode) {
    selectedFace = { object: hit.object, faceIndex: hit.faceIndex, point: hit.point.clone(), normal: hit.face.normal.clone() };
    select(hit.object);
    say('Face selected. Use Push / pull face to extrude it.');
    return true;
  }
  if (measureMode) {
    measurePoints.push(hit.point.clone());
    const marker = new THREE.Mesh(new THREE.SphereGeometry(.7,12,8),new THREE.MeshBasicMaterial({color:0x55d6d0,depthTest:false}));
    marker.position.copy(hit.point); scene.add(marker); measureMarkers.push(marker);
    if (measurePoints.length === 2) {
      const distance = measurePoints[0].distanceTo(measurePoints[1]);
      say('Measured distance: ' + distance.toFixed(2) + ' units.');
      measureMode=false; document.getElementById('measureBtn').classList.remove('selected');
      recordFeature('Measure distance');
    } else say('First point set. Select the second point.');
    return true;
  }
  return false;
}

document.getElementById('editVerticesBtn').onclick = beginVertexEdit;
document.getElementById('finishVerticesBtn').onclick = finishVertexEdit;
document.getElementById('roundCornersBtn').onclick = roundSelectedCorners;
document.getElementById('startSketchBtn').onclick = startSketch;
document.getElementById('finishSketchBtn').onclick = finishSketch;
document.getElementById('extrudeBtn').onclick = extrudeSelectedSketch;

renderer.domElement.addEventListener('pointerdown', event => {
  if (sketchMode) {
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, camera);
    const point = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), point)) {
      addSketchPoint(point);
    }
    return;
  }
  if (vertexMode) {
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(vertexHandles, false);
    if (hits.length) {
      activeVertexHandle = hits[0].object;
      transform.attach(activeVertexHandle);
    }
    return;
  }
  if (transform.dragging) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const pointer = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(objects, false);
  if (hits.length) { if (handleFaceOrMeasureHit(hits[0])) return; select(hits[0].object); }
});
const current = JSON.parse(localStorage.getItem('mf-current') || 'null');
if (current?.objects?.length) {
  if (current.name) document.querySelector('.page-title').textContent = current.name;
  current.objects.forEach(saved => addShape(geometryTypeFromSaved(saved.geometry), saved));
  renderList();
} else {
  // Put a visible starter cube in the scene so the workspace is never an empty canvas.
  addShape('box');
  say('Starter cube ready. Add more shapes from the left panel.');
}
 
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


// AI Design Refiner: sends the selected model, sketch, or written brief to a
// user-configured backend. No provider key is stored in this static website.
const aiState = { mode: 'model', sketchData: null, pendingDesign: null };
const AI_ENDPOINT = 'https://raujzsawwpmixwlcgcgs.supabase.co/functions/v1/public-ai-api';
const aiMessage = document.getElementById('aiRefinerMessage');
const aiSketchCanvas = document.getElementById('aiSketchCanvas');

// Supabase publishable/anon keys are designed for browser use.
// Never place the service-role key or LOVABLE_API_KEY in this file.
const SUPABASE_URL = 'https://raujzsawwpmixwlcgcgs.supabase.co';
const SUPABASE_ANON_KEY = 'PASTE_SUPABASE_PUBLISHABLE_OR_ANON_KEY_HERE';
const SUPABASE_CONFIGURED = Boolean(SUPABASE_ANON_KEY) &&
  !SUPABASE_ANON_KEY.includes('PASTE_SUPABASE_');
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let currentAuthSession = null;

const authMessage = document.getElementById('aiAuthMessage');
const authFields = document.getElementById('aiAuthFields');
const authEmail = document.getElementById('aiAuthEmail');
const authPassword = document.getElementById('aiAuthPassword');
const signInButton = document.getElementById('aiSignIn');
const signUpButton = document.getElementById('aiSignUp');
const signOutButton = document.getElementById('aiSignOut');
const refineButton = document.getElementById('runAiRefiner');

function showAuthMessage(message, isError = false) {
  if (!authMessage) return;
  authMessage.textContent = message;
  authMessage.classList.toggle('error', isError);
}

function updateAuthUI(session) {
  currentAuthSession = session || null;
  const signedIn = Boolean(currentAuthSession?.access_token);
  if (authFields) authFields.hidden = signedIn;
  if (signOutButton) signOutButton.hidden = !signedIn;
  if (refineButton) refineButton.disabled = !signedIn;
  if (signedIn) {
    showAuthMessage('Signed in as ' + (currentAuthSession.user?.email || 'your account') + '. Daily AI usage is limited.');
  } else if (!SUPABASE_CONFIGURED) {
    showAuthMessage('Account sign-in is being configured. The public Supabase key still needs to be added.');
  } else {
    showAuthMessage('Sign in or create a free account to use AI design refinement.');
  }
}

if (SUPABASE_CONFIGURED) {
  signInButton?.addEventListener('click', async () => {
    const email = authEmail?.value.trim();
    const password = authPassword?.value || '';
    if (!email || !password) return showAuthMessage('Enter your email address and password.', true);
    signInButton.disabled = true;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      updateAuthUI(data.session);
    } catch (error) {
      showAuthMessage(error.message || 'Could not sign in.', true);
    } finally {
      signInButton.disabled = false;
    }
  });

  signUpButton?.addEventListener('click', async () => {
    const email = authEmail?.value.trim();
    const password = authPassword?.value || '';
    if (!email || !password) return showAuthMessage('Enter your email address and choose a password.', true);
    if (password.length < 8) return showAuthMessage('Use a password with at least 8 characters.', true);
    signUpButton.disabled = true;
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.href }
      });
      if (error) throw error;
      if (data.session) updateAuthUI(data.session);
      else showAuthMessage('Account created. Check your email to confirm the account, then sign in.');
    } catch (error) {
      showAuthMessage(error.message || 'Could not create the account.', true);
    } finally {
      signUpButton.disabled = false;
    }
  });

  signOutButton?.addEventListener('click', async () => {
    signOutButton.disabled = true;
    const { error } = await supabase.auth.signOut();
    if (error) showAuthMessage(error.message || 'Could not sign out.', true);
    else updateAuthUI(null);
    signOutButton.disabled = false;
  });

  supabase.auth.onAuthStateChange((_event, session) => updateAuthUI(session));
  supabase.auth.getSession().then(({ data, error }) => {
    if (error) showAuthMessage(error.message || 'Could not restore your sign-in.', true);
    updateAuthUI(data?.session || null);
  });
} else {
  if (signInButton) signInButton.disabled = true;
  if (signUpButton) signUpButton.disabled = true;
  if (refineButton) refineButton.disabled = true;
  showAuthMessage('Add the Supabase publishable/anon key in the ModelForge configuration to enable accounts.');
}
function updateAiSelectionSummary() {
  const summary = document.getElementById('aiSelectionSummary');
  if (!summary) return;
  if (!selected) { summary.textContent = 'No object selected yet. Select a rough model in the viewport.'; return; }
  const size = new THREE.Box3().setFromObject(selected).getSize(new THREE.Vector3());
  summary.textContent = selected.name + ' · ' + size.x.toFixed(1) + ' × ' + size.y.toFixed(1) + ' × ' + size.z.toFixed(1) + ' mm';
}
const originalSelectForAI = select;
select = function(mesh, additive = false) {
  originalSelectForAI(mesh, additive);
  updateAiSelectionSummary();
};
document.querySelectorAll('[data-ai-mode]').forEach(tab => tab.addEventListener('click', () => {
  aiState.mode = tab.dataset.aiMode;
  document.querySelectorAll('[data-ai-mode]').forEach(item => item.classList.toggle('active', item === tab));
  document.getElementById('aiModelPanel').hidden = aiState.mode !== 'model';
  document.getElementById('aiSketchPanel').hidden = aiState.mode !== 'sketch';
  document.getElementById('aiTextPanel').hidden = aiState.mode !== 'text';
  aiMessage.textContent = aiState.mode === 'model' ? 'Select the rough 3D object you want refined.' : aiState.mode === 'sketch' ? 'Draw an outline or upload a sketch.' : 'Describe the object and what it should do.';
}));
if (aiSketchCanvas) {
  const ctx = aiSketchCanvas.getContext('2d');
  const drawBackground = () => { ctx.fillStyle = '#f5f7fb'; ctx.fillRect(0,0,aiSketchCanvas.width,aiSketchCanvas.height); ctx.strokeStyle='#dce2ec';ctx.lineWidth=1;for(let x=0;x<aiSketchCanvas.width;x+=32){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,aiSketchCanvas.height);ctx.stroke()}for(let y=0;y<aiSketchCanvas.height;y+=32){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(aiSketchCanvas.width,y);ctx.stroke()} };
  drawBackground();
  let drawing=false;
  const point=e=>{const r=aiSketchCanvas.getBoundingClientRect();return{x:(e.clientX-r.left)*aiSketchCanvas.width/r.width,y:(e.clientY-r.top)*aiSketchCanvas.height/r.height}};
  aiSketchCanvas.addEventListener('pointerdown',e=>{drawing=true;aiSketchCanvas.setPointerCapture(e.pointerId);const p=point(e);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.strokeStyle='#17243a';ctx.lineWidth=5;ctx.lineCap='round';ctx.lineJoin='round';});
  aiSketchCanvas.addEventListener('pointermove',e=>{if(!drawing)return;const p=point(e);ctx.lineTo(p.x,p.y);ctx.stroke();});
  const stop=()=>{if(drawing){drawing=false;aiState.sketchData=aiSketchCanvas.toDataURL('image/png');}};
  aiSketchCanvas.addEventListener('pointerup',stop);aiSketchCanvas.addEventListener('pointercancel',stop);
  document.getElementById('clearAiSketch').onclick=()=>{drawBackground();aiState.sketchData=null;};
  document.getElementById('aiSketchUpload').addEventListener('change',event=>{const file=event.target.files?.[0];if(!file)return;const reader=new FileReader();reader.onload=()=>{aiState.sketchData=reader.result;const img=new Image();img.onload=()=>{drawBackground();const scale=Math.min(aiSketchCanvas.width/img.width,aiSketchCanvas.height/img.height);const w=img.width*scale,h=img.height*scale;ctx.drawImage(img,(aiSketchCanvas.width-w)/2,(aiSketchCanvas.height-h)/2,w,h);};img.src=reader.result;};reader.readAsDataURL(file);});
}
function aiModelPayload() {
  if (!selected) throw new Error('Select a 3D object first.');
  return {name:selected.name,geometry:selected.geometry.toJSON(),position:selected.position.toArray(),rotation:selected.rotation.toArray(),scale:selected.scale.toArray(),dimensions:(()=>{const s=new THREE.Box3().setFromObject(selected).getSize(new THREE.Vector3());return{x:s.x,y:s.y,z:s.z};})()};
}
function extractAiDesign(payload) {
  let value = payload?.design || payload?.result || payload?.data || payload;
  if (value?.choices?.[0]?.message?.content) value = value.choices[0].message.content;
  else if (value?.message?.content) value = value.message.content;
  else if (value?.response) value = value.response;
  else if (value?.content && typeof value.content !== 'object') value = value.content;
  if (typeof value === 'string') {
    const cleaned = value.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/,'').trim();
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) value = JSON.parse(cleaned.slice(first, last + 1));
    else throw new Error('The AI replied, but did not return a structured 3D design. Ask it to return JSON.');
  }
  if (value?.geometryType && value?.dimensions) return value;
  if (value?.geometry_type && value?.dimensions) return { ...value, geometryType: value.geometry_type };
  throw new Error('The AI response did not include geometryType and dimensions. Check the public-ai-api response format.');
}

document.getElementById('runAiRefiner')?.addEventListener('click', async () => {
  const endpoint = AI_ENDPOINT;
  const button = document.getElementById('runAiRefiner');
  let input;
  try {
    if (aiState.mode === 'model') input = { type: 'model', model: aiModelPayload() };
    else if (aiState.mode === 'sketch') {
      if (!aiState.sketchData) throw new Error('Draw or upload a sketch first.');
      input = { type: 'sketch', image: aiState.sketchData };
    } else {
      const prompt = document.getElementById('aiDesignPrompt').value.trim();
      if (!prompt) throw new Error('Write a short description first.');
      input = { type: 'text', prompt };
    }
  } catch (error) { aiMessage.textContent = error.message; return; }

  const preferences = {
    preserveIntent: document.getElementById('aiPreserveIntent').checked,
    practicalGeometry: document.getElementById('aiPracticalDesign').checked,
    units: 'mm'
  };
  const designInstructions = [
    'You are the design-refinement assistant inside ModelForge, a browser-based 3D CAD modeller.',
    'Interpret the user input as a real-world product or object concept. Preserve the intended function and improve practical proportions.',
    'Return ONLY valid JSON with this exact shape: {"name":"short design name","geometryType":"box|sphere|cylinder|cone|torus","dimensions":{"x":20,"y":20,"z":20},"description":"brief explanation"}.',
    'All dimensions must be positive numbers in millimetres. Choose the closest useful base solid and realistic overall dimensions.',
    'Do not include markdown fences or text outside the JSON.'
  ].join(' ');

  const userContent = input.type === 'sketch'
    ? [{ type: 'text', text: designInstructions + '\nUser preferences: ' + JSON.stringify(preferences) + '\nThe attached image is the submitted design sketch. Interpret its silhouette and intended object.' },
       { type: 'image_url', image_url: { url: input.image } }]
    : designInstructions + '\nUser design input: ' + JSON.stringify(input) + '\nUser preferences: ' + JSON.stringify(preferences);

  if (!SUPABASE_CONFIGURED) {
    aiMessage.textContent = 'Account authentication is not configured yet. Add the Supabase publishable/anon key.';
    return;
  }

  const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionResult?.session?.access_token;
  if (sessionError || !accessToken) {
    updateAuthUI(null);
    aiMessage.textContent = 'Please sign in before refining a design.';
    return;
  }

  button.disabled = true;
  button.textContent = 'Refining…';
  aiMessage.textContent = 'Analysing your design…';
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': 'Bearer ' + accessToken
      },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: 'Return a practical CAD concept as strict JSON only.' },
          { role: 'user', content: userContent }
        ],
        input,
        preferences
      })
    });
    const responseText = await response.text();
    if (!response.ok) {
      let detail = responseText;
      try { detail = JSON.parse(responseText).error || JSON.parse(responseText).message || responseText; } catch (_) {}
      throw new Error('AI request failed (HTTP ' + response.status + '): ' + String(detail).slice(0, 220));
    }
    let payload;
    try { payload = JSON.parse(responseText); }
    catch (_) { payload = responseText; }
    const result = extractAiDesign(payload);
    if (!['box', 'sphere', 'cylinder', 'cone', 'torus'].includes(result.geometryType)) {
      throw new Error('The AI returned an unsupported base shape: ' + result.geometryType);
    }
    const dims = result.dimensions || {};
    const dimensions = {
      x: Math.max(1, Math.min(10000, Number(dims.x) || 20)),
      y: Math.max(1, Math.min(10000, Number(dims.y) || 20)),
      z: Math.max(1, Math.min(10000, Number(dims.z) || 20))
    };
    aiState.pendingDesign = {
      name: String(result.name || 'AI refined concept').slice(0, 80),
      geometryType: result.geometryType,
      dimensions,
      description: String(result.description || 'Refined concept ready to preview.').slice(0, 500)
    };
    document.getElementById('aiPreviewName').textContent = aiState.pendingDesign.name;
    document.getElementById('aiPreviewDescription').textContent =
      aiState.pendingDesign.description + ' Suggested size: ' +
      dimensions.x + ' × ' + dimensions.y + ' × ' + dimensions.z + ' mm.';
    document.getElementById('aiRefinerPreview').hidden = false;
    aiMessage.textContent = 'Refinement received. Review the concept before applying it.';
  } catch (error) {
    aiMessage.textContent = 'Could not refine: ' + error.message;
  } finally {
    button.disabled = !currentAuthSession?.access_token;
    button.textContent = '✦ Refine design';
  }
});
document.getElementById('applyAiDesign')?.addEventListener('click',()=>{
  const design=aiState.pendingDesign;if(!design)return;
  const mesh=addShape(design.geometryType);
  mesh.name=design.name;
  const base=new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
  mesh.scale.set(design.dimensions.x/(base.x||1),design.dimensions.y/(base.y||1),design.dimensions.z/(base.z||1));
  mesh.updateMatrixWorld(true);updateFields();renderList();recordFeature('Apply AI refined concept');
  aiMessage.textContent='Concept added to your workspace. Review dimensions and geometry before manufacturing.';
  document.getElementById('aiRefinerPreview').hidden=true;aiState.pendingDesign=null;
});
updateAiSelectionSummary();

const aiStatusBadge=document.getElementById('aiConnectionStatus');
aiStatusBadge.textContent='AI design assistant';

// Undo: remember the scene after each change and step back through those snapshots.
const undoHistory = [];
const snapshot = () => JSON.stringify(projectData().objects);
function remember() {
  if (transform.dragging) return;
  const state = snapshot();
  if (state === undoHistory[undoHistory.length - 1]) return;
  undoHistory.push(state);
  if (undoHistory.length > 30) undoHistory.shift();
}
function undo() {
  if (sketchMode) return say('Finish the sketch before using Undo.');
  if (transform.dragging) return;
  remember();
  if (undoHistory.length < 2) return say('Nothing to undo.');
  undoHistory.pop();
  vertexMode = false;
  clearVertexHandles();
  selectedFace = null;
  const selectedName = selected?.name;
  select(null);
  objects.splice(0).forEach(mesh => scene.remove(mesh));
  JSON.parse(undoHistory[undoHistory.length - 1]).forEach(saved => {
    const mesh = new THREE.Mesh(
      restoreGeometry(saved.geometryData, saved.userData.primitiveType),
      new THREE.MeshStandardMaterial({ color: saved.color, metalness: 0.18, roughness: 0.38, side: saved.userData.isSketch ? THREE.DoubleSide : THREE.FrontSide })
    );
    mesh.name = saved.name;
    mesh.userData = saved.userData;
    mesh.position.fromArray(saved.position);
    mesh.rotation.fromArray(saved.rotation);
    mesh.scale.fromArray(saved.scale);
    mesh.updateMatrixWorld(true);
    scene.add(mesh);
    objects.push(mesh);
  });
  select(objects.find(mesh => mesh.name === selectedName) || null);
  if (!selected) document.getElementById('objectName').value = '';
  undoHistory[undoHistory.length - 1] = snapshot();
  recordFeature('Undo');
  say('Last change undone.');
}
const rememberSoon = () => setTimeout(remember, 0);
document.addEventListener('click', rememberSoon);
document.addEventListener('change', rememberSoon);
transform.addEventListener('mouseUp', rememberSoon);
document.getElementById('undoBtn').onclick = undo;
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== 'z') return;
  if (event.target.matches('input:not([type="checkbox"]), textarea')) return;
  event.preventDefault();
  undo();
});
remember();
