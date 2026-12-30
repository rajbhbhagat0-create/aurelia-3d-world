import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface HouseBVHEntry {
  name: string;
  mesh: THREE.Mesh;
  bvh: MeshBVH;
  bounds: THREE.Box3;
}

/**
 * Mesh-accurate triangle/BVH collision engine built directly from the actual walls, floors,
 * stairs, railings, and stilts of fantasy_house.glb and house_modern.glb.
 * Enables walking up stairs, through open doorways, into every room & balcony, AND exact car crashes!
 */
export class HouseBVHSystem {
  public readonly entries: HouseBVHEntry[] = [];
  private raycaster = new THREE.Raycaster();
  private readonly downDir = new THREE.Vector3(0, -1, 0);
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpSegment = new THREE.Line3();
  private readonly tmpTriPoint = new THREE.Vector3();
  private readonly tmpSegPoint = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpOrigin = new THREE.Vector3();

  constructor() {
    this.raycaster.firstHitOnly = true;
  }

  public addHouse(name: string, root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    const parts: THREE.BufferGeometry[] = [];

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      const matName = matList.map((m) => (m?.name || '').toLowerCase()).join(' ');
      // Exclude non-structural alpha foliage/thatch fringe so roof eaves don't block upstairs headroom,
      // while keeping ALL wood floors, walls, stairs, railings, pillars, concrete slabs, and roofs solid!
      if (/thatch/.test(matName)) return;

      const src = obj.geometry;
      if (!src || !src.attributes.position) return;

      const cloned = src.index ? src.toNonIndexed() : src.clone();
      // Keep only position attribute for minimal memory & ultra-fast BVH build
      for (const key of Object.keys(cloned.attributes)) {
        if (key !== 'position') cloned.deleteAttribute(key);
      }
      cloned.applyMatrix4(obj.matrixWorld);
      parts.push(cloned);
    });

    if (parts.length === 0) return;

    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) return;

    merged.computeBoundingBox();
    const bvh = new MeshBVH(merged);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, visible: false });
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `bvh_${name}`;
    (mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = bvh;

    this.entries.push({
      name,
      mesh,
      bvh,
      bounds: merged.boundingBox!.clone().expandByScalar(1.2),
    });
  }

  /**
   * Returns highest walkable floor/stair/balcony Y beneath (x, y + stepCheck, z), or null if not over a house surface.
   */
  public sampleFloorY(x: number, feetY: number, z: number, stepUp = 0.85, maxDrop = 16.0): number | null {
    let bestY: number | null = null;
    this.tmpOrigin.set(x, feetY + stepUp, z);
    this.raycaster.set(this.tmpOrigin, this.downDir);
    this.raycaster.near = 0;
    this.raycaster.far = stepUp + maxDrop;

    for (const entry of this.entries) {
      if (
        x < entry.bounds.min.x ||
        x > entry.bounds.max.x ||
        z < entry.bounds.min.z ||
        z > entry.bounds.max.z
      ) {
        continue;
      }
      const hits = this.raycaster.intersectObject(entry.mesh, false);
      if (hits.length > 0) {
        const hit = hits[0];
        // Ignore steep vertical walls as floors — allow stairs/ramps up to ~62 deg!
        if (hit.face && Math.abs(hit.face.normal.y) > 0.42) {
          const hy = hit.point.y;
          if (bestY === null || hy > bestY) bestY = hy;
        }
      }
    }
    return bestY;
  }

  /**
   * Resolves horizontal capsule collision against actual house walls, pillars, and railings,
   * while allowing smooth stepping over stairs and walking cleanly through open doorways!
   */
  public resolveCapsule(
    pos: THREE.Vector3,
    radius: number,
    height: number,
    stepHeight = 0.52,
  ): boolean {
    let collided = false;
    // Start capsule segment above stepHeight so floor planks & low stair risers never snag horizontal movement!
    const segStartY = pos.y + stepHeight + radius * 0.6;
    const segEndY = pos.y + Math.max(stepHeight + radius * 0.7, height - radius * 0.45);

    for (const entry of this.entries) {
      if (
        pos.x + radius < entry.bounds.min.x ||
        pos.x - radius > entry.bounds.max.x ||
        pos.z + radius < entry.bounds.min.z ||
        pos.z - radius > entry.bounds.max.z ||
        segEndY + radius < entry.bounds.min.y ||
        segStartY - radius > entry.bounds.max.y
      ) {
        continue;
      }

      // 3 micro-iterations for clean corner sliding inside rooms and doorways
      for (let iter = 0; iter < 3; iter++) {
        this.tmpSegment.set(
          new THREE.Vector3(pos.x, segStartY, pos.z),
          new THREE.Vector3(pos.x, segEndY, pos.z),
        );
        this.tmpBox.makeEmpty();
        this.tmpBox.expandByPoint(this.tmpSegment.start);
        this.tmpBox.expandByPoint(this.tmpSegment.end);
        this.tmpBox.expandByScalar(radius);

        let iterPushed = false;
        entry.bvh.shapecast({
          intersectsBounds: (box) => box.intersectsBox(this.tmpBox),
          intersectsTriangle: (tri) => {
            // Skip nearly horizontal floor/ceiling/stair faces so player glides over floors & stairs!
            tri.getNormal(this.tmpNormal);
            if (Math.abs(this.tmpNormal.y) > 0.62) return false;

            const dist = tri.closestPointToSegment(
              this.tmpSegment,
              this.tmpTriPoint,
              this.tmpSegPoint,
            );
            if (dist < radius) {
              // Push horizontally away from the wall triangle
              let dx = this.tmpSegPoint.x - this.tmpTriPoint.x;
              let dz = this.tmpSegPoint.z - this.tmpTriPoint.z;
              const hLen = Math.hypot(dx, dz);
              if (hLen < 1e-5) {
                dx = this.tmpNormal.x;
                dz = this.tmpNormal.z;
                const nLen = Math.hypot(dx, dz) || 1;
                dx /= nLen;
                dz /= nLen;
              } else {
                dx /= hLen;
                dz /= hLen;
              }
              const depth = radius - dist;
              pos.x += dx * depth;
              pos.z += dz * depth;
              this.tmpSegment.start.x = pos.x;
              this.tmpSegment.start.z = pos.z;
              this.tmpSegment.end.x = pos.x;
              this.tmpSegment.end.z = pos.z;
              collided = true;
              iterPushed = true;
            }
            return false;
          },
        });
        if (!iterPushed) break;
      }
    }
    return collided;
  }

  /**
   * Checks horizontal vehicle collision circle/capsule against house walls & stilts for McLaren crashes.
   */
  public collideVehicleCircle(
    x: number,
    y: number,
    z: number,
    radius: number,
    height = 1.15,
  ): { hit: boolean; pushX: number; pushZ: number; hitX: number; hitZ: number } {
    let pushX = 0;
    let pushZ = 0;
    let hitX = x;
    let hitZ = z;
    let hit = false;

    const segStartY = y + 0.42;
    const segEndY = y + height;

    for (const entry of this.entries) {
      if (
        x + radius < entry.bounds.min.x ||
        x - radius > entry.bounds.max.x ||
        z + radius < entry.bounds.min.z ||
        z - radius > entry.bounds.max.z
      ) {
        continue;
      }

      this.tmpSegment.set(new THREE.Vector3(x, segStartY, z), new THREE.Vector3(x, segEndY, z));
      this.tmpBox.makeEmpty();
      this.tmpBox.expandByPoint(this.tmpSegment.start);
      this.tmpBox.expandByPoint(this.tmpSegment.end);
      this.tmpBox.expandByScalar(radius);

      entry.bvh.shapecast({
        intersectsBounds: (box) => box.intersectsBox(this.tmpBox),
        intersectsTriangle: (tri) => {
          tri.getNormal(this.tmpNormal);
          if (Math.abs(this.tmpNormal.y) > 0.65) return false;
          const dist = tri.closestPointToSegment(this.tmpSegment, this.tmpTriPoint, this.tmpSegPoint);
          if (dist < radius) {
            let dx = x - this.tmpTriPoint.x;
            let dz = z - this.tmpTriPoint.z;
            const len = Math.hypot(dx, dz) || 1;
            dx /= len;
            dz /= len;
            const overlap = radius - dist;
            if (Math.hypot(dx * overlap, dz * overlap) > Math.hypot(pushX, pushZ)) {
              pushX = dx * overlap;
              pushZ = dz * overlap;
              hitX = this.tmpTriPoint.x;
              hitZ = this.tmpTriPoint.z;
            }
            hit = true;
          }
          return false;
        },
      });
    }

    return { hit, pushX, pushZ, hitX, hitZ };
  }

  public dispose(): void {
    for (const e of this.entries) {
      e.mesh.geometry.dispose();
      (e.mesh.material as THREE.Material).dispose();
    }
    this.entries.length = 0;
  }
}
