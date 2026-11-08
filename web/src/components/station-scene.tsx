"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";

/* Clay-style 3D "job station": a two-storey pod with lamplit windows, a radar dish that keeps
   scanning, and job cards orbiting it. Pauses offscreen, when the tab is hidden, and holds a still
   frame for reduced motion. Loaded lazily so three.js never blocks the page. */

export type StationCard = { title: string; city: string; score: number };

export function StationScene({ cards, className }: { cards: StationCard[]; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const cardKey = cards.map((c) => `${c.title}|${c.city}|${c.score}`).join("~");

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { RoundedBoxGeometry } = await import("three/examples/jsm/geometries/RoundedBoxGeometry.js");
      if (disposed) return;

      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      } catch {
        return; // no WebGL: the page still has its glow backdrop
      }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.95;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.VSMShadowMap;
      el.appendChild(renderer.domElement);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
      const camHome = new THREE.Vector3(8.8, 5.0, 10.6);
      const lookAt = new THREE.Vector3(0.1, 1.25, 0);

      const owned: { dispose(): void }[] = [];
      const own = <T extends { dispose(): void }>(x: T) => { owned.push(x); return x; };

      // lights: soft sky, warm sun, lamplight inside
      const hemi = new THREE.HemisphereLight(0xf4f7f2, 0x7d8a82, 1.05);
      scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xfff0dc, 1.55);
      sun.position.set(5, 9, 6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.left = -7; sun.shadow.camera.right = 7; sun.shadow.camera.top = 7; sun.shadow.camera.bottom = -7;
      sun.shadow.radius = 7;
      sun.shadow.blurSamples = 16;
      sun.shadow.bias = -0.0005;
      scene.add(sun);

      const mat = (color: number, rough = 0.85) => own(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 }));
      const clay = mat(0xd3dad0), clayMid = mat(0xc0cac0), clayDeep = mat(0xa8b4aa), frame = mat(0x4b5650, 0.55);
      const interior = (() => {
        const c = document.createElement("canvas"); c.width = 512; c.height = 160;
        const g = c.getContext("2d")!;
        const grd = g.createLinearGradient(0, 0, 0, 160);
        grd.addColorStop(0, "#ffd9a3"); grd.addColorStop(0.55, "#ffb35f"); grd.addColorStop(1, "#e9822f");
        g.fillStyle = grd; g.fillRect(0, 0, 512, 160);
        g.fillStyle = "rgba(150,70,20,0.35)"; // shelves, desks, a chair: just enough to read as a room
        for (const [x, y, w, h] of [[30, 96, 120, 8], [44, 104, 8, 56], [128, 104, 8, 56], [210, 70, 26, 90], [300, 104, 150, 8], [320, 112, 8, 48], [430, 112, 8, 48], [470, 40, 30, 120]]) g.fillRect(x, y, w, h);
        const lampGlow = g.createRadialGradient(380, 46, 0, 380, 46, 60);
        lampGlow.addColorStop(0, "rgba(255,248,230,0.95)"); lampGlow.addColorStop(1, "rgba(255,248,230,0)");
        g.fillStyle = lampGlow; g.fillRect(300, 0, 160, 120);
        const t = own(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace;
        return t;
      })();
      const lamp = own(new THREE.MeshStandardMaterial({ color: 0x000000, map: interior, emissive: 0xffffff, emissiveMap: interior, emissiveIntensity: 1.15, roughness: 0.4 }));
      const vent = own(new THREE.MeshStandardMaterial({ color: 0xffb35f, emissive: 0xff8f33, emissiveIntensity: 1.4, roughness: 0.4 }));
      const bulb = own(new THREE.MeshStandardMaterial({ color: 0xfff4e4, emissive: 0xffe2bf, emissiveIntensity: 1.1, roughness: 0.3 }));
      const tip = own(new THREE.MeshStandardMaterial({ color: 0xffb25e, emissive: 0xff9a3c, emissiveIntensity: 2 }));

      const box = (w: number, h: number, d: number, r: number, m: import("three").Material, x = 0, y = 0, z = 0) => {
        const mesh = new THREE.Mesh(own(new RoundedBoxGeometry(w, h, d, 5, r)), m);
        mesh.position.set(x, y, z);
        mesh.castShadow = true; mesh.receiveShadow = true;
        return mesh;
      };

      const station = new THREE.Group();
      scene.add(station);

      // base platform and its underside pod with vents
      station.add(box(5.6, 0.34, 3.2, 0.16, clay, 0, 0, 0));
      station.add(box(3.6, 0.55, 2.1, 0.22, clayMid, 0.2, -0.42, 0));
      for (const vx of [-0.6, 0.9]) station.add(box(0.75, 0.16, 0.06, 0.04, vent, vx, -0.42, 1.06));

      // ground floor: lamplit room
      const ground = box(3.4, 1.2, 2.2, 0.28, clay, 0.75, 0.77, -0.15);
      station.add(ground);
      station.add(box(2.5, 0.78, 0.05, 0.03, lamp, 0.95, 0.77, 0.96));
      for (const mx of [-0.25, 0.55, 1.35, 2.15]) station.add(box(0.05, 0.82, 0.08, 0.02, frame, mx, 0.77, 0.99));
      station.add(box(0.55, 0.95, 0.12, 0.08, clayDeep, -0.95, 0.72, 0.95)); // door
      station.add(box(0.3, 0.42, 0.04, 0.03, frame, -0.95, 0.85, 1.02));

      // upper floor: cantilevered ribbon window
      station.add(box(4.6, 1.05, 2.7, 0.38, clay, -0.15, 1.95, -0.15));
      station.add(box(3.9, 0.58, 0.05, 0.03, lamp, -0.15, 1.97, 1.2));
      for (const mx of [-1.95, -0.95, 0.05, 1.05, 1.65]) station.add(box(0.05, 0.62, 0.08, 0.02, frame, mx, 1.97, 1.23));
      station.add(box(0.05, 0.5, 1.4, 0.02, lamp, 2.18, 1.97, -0.3)); // side window
      station.add(box(1.3, 0.55, 1.6, 0.22, clayMid, -1.35, 2.72, -0.55)); // roof cabin

      // radar dish that keeps scanning
      const radar = new THREE.Group();
      radar.position.set(1.1, 2.55, -0.4);
      const stem = new THREE.Mesh(own(new THREE.CylinderGeometry(0.06, 0.08, 0.5, 16)), frame);
      stem.position.y = 0.25; stem.castShadow = true;
      radar.add(stem);
      const profile = Array.from({ length: 14 }, (_, i) => { const r = (i / 13) * 0.62; return new THREE.Vector2(r, r * r * 0.9); });
      const dish = new THREE.Mesh(own(new THREE.LatheGeometry(profile, 48)),
        own(new THREE.MeshStandardMaterial({ color: 0xe6ebe3, roughness: 0.65, side: THREE.DoubleSide })));
      dish.rotation.x = -Math.PI * 0.32;
      dish.position.y = 0.55;
      dish.castShadow = true;
      const feedArm = new THREE.Mesh(own(new THREE.CylinderGeometry(0.015, 0.015, 0.42, 6)), frame);
      feedArm.position.y = 0.2;
      dish.add(feedArm);
      const feed = new THREE.Mesh(own(new THREE.SphereGeometry(0.055, 16, 16)), tip);
      feed.position.set(0, 0.42, 0);
      dish.add(feed);
      radar.add(dish);
      station.add(radar);

      // antenna with a blinking tip
      const mast = new THREE.Mesh(own(new THREE.CylinderGeometry(0.025, 0.025, 1.0, 8)), frame);
      mast.position.set(-1.8, 3.45, -0.75); mast.castShadow = true;
      station.add(mast);
      const blink = new THREE.Mesh(own(new THREE.SphereGeometry(0.07, 16, 16)), tip);
      blink.position.set(-1.8, 3.98, -0.75);
      station.add(blink);

      // glow lamps on the deck
      for (const [lx, lz] of [[-2.35, 1.05], [-0.3, 1.25]]) {
        const s = new THREE.Mesh(own(new THREE.SphereGeometry(0.33, 32, 24)), bulb);
        s.position.set(lx, 0.5, lz); s.castShadow = true;
        station.add(s);
        const pl = new THREE.PointLight(0xffd7a8, 3.2, 3.2, 1.6);
        pl.position.set(lx, 0.6, lz + 0.2);
        station.add(pl);
      }
      for (const [px, py] of [[0.95, 0.8], [-0.15, 1.95]]) {
        const pl = new THREE.PointLight(0xffa24a, 6, 4.2, 1.6);
        pl.position.set(px, py, 1.6);
        station.add(pl);
      }

      // soft halo sprites stand in for bloom
      const halo = (() => {
        const c = document.createElement("canvas"); c.width = c.height = 128;
        const g = c.getContext("2d")!;
        const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grd.addColorStop(0, "rgba(255,190,120,0.55)"); grd.addColorStop(1, "rgba(255,190,120,0)");
        g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
        return own(new THREE.CanvasTexture(c));
      })();
      const haloMat = own(new THREE.SpriteMaterial({ map: halo, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      for (const [hx, hy, hz, s] of [[0.95, 0.8, 1.2, 3.4], [-0.15, 1.97, 1.45, 4.6], [-2.35, 0.5, 1.2, 1.6], [-0.3, 0.5, 1.4, 1.6]]) {
        const sp = new THREE.Sprite(haloMat); sp.position.set(hx, hy, hz); sp.scale.set(s, s * 0.7, 1);
        station.add(sp);
      }

      // ground: real shadow + soft contact shadow
      const floor = new THREE.Mesh(own(new THREE.PlaneGeometry(40, 40)), own(new THREE.ShadowMaterial({ opacity: 0.14 })));
      floor.rotation.x = -Math.PI / 2; floor.position.y = -1.25; floor.receiveShadow = true;
      scene.add(floor);
      const contact = (() => {
        const c = document.createElement("canvas"); c.width = c.height = 128;
        const g = c.getContext("2d")!;
        const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grd.addColorStop(0, "rgba(30,40,35,0.45)"); grd.addColorStop(1, "rgba(30,40,35,0)");
        g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
        return own(new THREE.CanvasTexture(c));
      })();
      const contactMesh = new THREE.Mesh(own(new THREE.PlaneGeometry(7.5, 4.6)),
        own(new THREE.MeshBasicMaterial({ map: contact, transparent: true, depthWrite: false })));
      contactMesh.rotation.x = -Math.PI / 2; contactMesh.position.y = -1.24;
      scene.add(contactMesh);

      // night mode: dim the sky, let the lamplight carry the scene
      const applyTheme = () => {
        const dark = document.documentElement.dataset.theme === "dark";
        hemi.intensity = dark ? 0.42 : 1.05;
        sun.intensity = dark ? 0.55 : 1.55;
        renderer.toneMappingExposure = dark ? 0.9 : 0.95;
        (floor.material as import("three").ShadowMaterial).opacity = dark ? 0.3 : 0.14;
        if (reduce) renderer.render(scene, camera);
      };
      applyTheme();
      window.addEventListener("jf-theme", applyTheme);

      // orbiting job cards
      const font = getComputedStyle(document.body).fontFamily;
      const cardTex = (c: StationCard) => {
        const cv = document.createElement("canvas"); cv.width = 640; cv.height = 220;
        const g = cv.getContext("2d")!;
        g.fillStyle = "rgba(250,251,248,0.94)";
        g.beginPath(); g.roundRect(6, 6, 628, 208, 44); g.fill();
        g.strokeStyle = "rgba(255,255,255,1)"; g.lineWidth = 3; g.stroke();
        const tone = c.score >= 75 ? "#2c6a52" : c.score >= 50 ? "#b8661a" : "#a9432c";
        g.lineWidth = 14; g.strokeStyle = "rgba(22,32,28,0.10)";
        g.beginPath(); g.arc(112, 110, 58, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = tone; g.lineCap = "round";
        g.beginPath(); g.arc(112, 110, 58, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * c.score) / 100); g.stroke();
        g.fillStyle = tone; g.textAlign = "center"; g.textBaseline = "middle";
        g.font = `600 46px ${font}`; g.fillText(String(c.score), 112, 112);
        g.textAlign = "left"; g.fillStyle = "#16201c";
        g.font = `600 38px ${font}`;
        let t = c.title;
        while (g.measureText(t).width > 430 && t.length > 4) t = t.slice(0, -2);
        if (t !== c.title) t = t.trimEnd() + "…";
        g.fillText(t, 196, 88);
        g.fillStyle = "#43524a"; g.font = `400 32px ${font}`;
        g.fillText(c.city, 196, 140);
        const tex = own(new THREE.CanvasTexture(cv));
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        return tex;
      };
      const orbit = cards.slice(0, 4).map((c, i, arr) => {
        // cards float above the building: never clipped by walls or mullions
        const sp = new THREE.Sprite(own(new THREE.SpriteMaterial({ map: cardTex(c), transparent: true, depthTest: false, depthWrite: false })));
        sp.renderOrder = 10 + i;
        sp.scale.set(2.3, 0.79, 1);
        scene.add(sp);
        return { sp, phase: (i / Math.max(1, arr.length)) * Math.PI * 2 + 0.4, h: 0.7 + (i % 2) * 1.7, r: 2.9 + (i % 2) * 0.25 };
      });

      // sizing, pointer parallax, visibility
      const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
      const onPointer = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        pointer.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        pointer.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      };
      window.addEventListener("pointermove", onPointer, { passive: true });

      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        const narrow = w / h < 1.05;
        camera.zoom = narrow ? 0.8 : 1.08;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      let visible = true, raf = 0, last = performance.now(), t = 0;
      const start = performance.now();
      const io = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) loop(); });
      io.observe(el);

      function draw(dt: number) {
        t += dt;
        const intro = reduce ? 1 : Math.min(1, (performance.now() - start) / 1800);
        const ease = 1 - Math.pow(1 - intro, 3);
        pointer.x += (pointer.tx - pointer.x) * 0.04;
        pointer.y += (pointer.ty - pointer.y) * 0.04;

        camera.position.copy(camHome).multiplyScalar(1.28 - 0.28 * ease);
        camera.position.x += pointer.x * 0.9;
        camera.position.y += -pointer.y * 0.5;
        camera.lookAt(lookAt);

        if (!reduce) {
          station.position.y = Math.sin(t * 0.7) * 0.09;
          station.rotation.y = Math.sin(t * 0.18) * 0.1 - 0.18;
          radar.rotation.y += dt * 0.9;
          (tip as import("three").MeshStandardMaterial).emissiveIntensity = 1.2 + Math.max(0, Math.sin(t * 3)) * 2.2;
        } else {
          station.rotation.y = -0.18;
        }
        orbit.forEach((o, i) => {
          const a = o.phase + (reduce ? 0.6 : t * 0.16);
          o.sp.position.set(Math.cos(a) * o.r, o.h + Math.sin(t * 0.9 + i) * (reduce ? 0 : 0.12), Math.sin(a) * o.r * 0.7);
          (o.sp.material as import("three").SpriteMaterial).opacity = ease;
        });
        renderer.render(scene, camera);
      }

      function loop() {
        cancelAnimationFrame(raf);
        if (disposed || !visible || document.hidden) return;
        const now = performance.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        draw(dt);
        if (!reduce) raf = requestAnimationFrame(loop);
      }
      const onVis = () => { last = performance.now(); loop(); };
      document.addEventListener("visibilitychange", onVis);

      draw(0);
      setReady(true);
      loop();

      cleanup = () => {
        cancelAnimationFrame(raf);
        io.disconnect(); ro.disconnect();
        window.removeEventListener("pointermove", onPointer);
        window.removeEventListener("jf-theme", applyTheme);
        document.removeEventListener("visibilitychange", onVis);
        owned.forEach((o) => o.dispose());
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => { disposed = true; cleanup(); };
  }, [cardKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={host} aria-hidden="true"
      className={cn("relative transition-opacity duration-1000", ready ? "opacity-100" : "opacity-0", className)} />
  );
}
