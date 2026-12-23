/*
  Personaliza tu MAI
  Editor sin librerías: el cliente agrega MAIs, los mueve, agranda/achica y gira
  dentro del área de impresión de la prenda (frente / espalda).
  Un solo manejador de punteros en el escenario cubre arrastrar, escalar, girar y pellizcar,
  y actualiza el nodo en vivo (no lo reconstruye a mitad del gesto).
  El diseño viaja al carrito como propiedades del producto y se guarda en la sesión.
*/
(function () {
  'use strict';

  var MIN_W = 0.12;   // ancho mínimo de un MAI, como fracción del ancho del área
  var MAX_W = 1;      // máximo: todo el ancho del área
  var STEP = 0.02;
  var SNAP_X = 0.015; // imán al centro
  var SNAP_ROT = 5;   // grados para enderezar solo

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function uid() { return 'm' + Math.random().toString(36).slice(2, 8); }
  function normRot(r) { r = r % 360; if (r > 180) r -= 360; if (r <= -180) r += 360; return r; }
  function snapRot(r) {
    var m = Math.round(r / 90) * 90;
    return Math.abs(r - m) < SNAP_ROT ? normRot(m) : normRot(r);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function Editor(root) {
    this.root = root;
    this.cfg = JSON.parse(root.querySelector('[data-mp-config]').textContent);
    this.key = 'mai-mp:' + (root.getAttribute('data-key') || 'x');
    this.side = 'frente';
    this.items = [];          // {id, mai, side, x, y, w, rot}
    this.selected = null;
    this.color = this.cfg.colors[0];
    this.nodes = {};          // id -> nodo en el área
    this.ptrs = {};           // punteros activos sobre el escenario
    this.g = null;            // gesto en curso

    var q = function (s) { return root.querySelector(s); };
    this.stage = q('[data-mp-stage]');
    this.area = q('[data-mp-area]');
    this.empty = q('[data-mp-empty]');
    this.status = q('[data-mp-status]');
    this.live = q('[data-mp-live]');
    this.count = q('[data-mp-count]');
    this.reset = q('[data-mp-reset]');
    this.sizeInput = q('[data-mp-size]');
    this.sizeCm = q('[data-mp-size-cm]');
    this.tools = q('[data-mp-selected]');
    this.barHint = q('[data-mp-bar-hint]');
    this.toast = q('[data-mp-toast]');
    this.toastText = q('[data-mp-toast-text]');
    this.undoBtn = q('[data-mp-undo]');
    this.submit = q('[data-mp-submit]');
    this.form = q('[data-mp-form]');
    this.done = q('[data-mp-done]');
    this.price = q('[data-mp-price]');
    this.sideTag = q('[data-mp-side-tag]');
    this.keysId = (root.querySelector('[id^="mp-keys-"]') || {}).id;

    this.restore();
    this.bindUI();
    this.bindStage();
    this.applyColor();
    this.applySide(true);
    this.render();
  }

  /* ---------- Datos ---------- */
  Editor.prototype.mai = function (id) {
    return this.cfg.mais.filter(function (m) { return m.id === id; })[0];
  };
  Editor.prototype.byId = function (id) {
    return this.items.filter(function (it) { return it.id === id; })[0] || null;
  };
  Editor.prototype.current = function () { return this.byId(this.selected); };
  Editor.prototype.sideItems = function () {
    var s = this.side;
    return this.items.filter(function (it) { return it.side === s; });
  };
  Editor.prototype.sizeText = function (it) {
    var m = this.mai(it.mai), cmW = this.cfg.area.cmW;
    return Math.round(it.w * cmW) + ' × ' + Math.round(it.w * cmW * m.ratio) + ' cm';
  };

  Editor.prototype.save = function () {
    try {
      sessionStorage.setItem(this.key, JSON.stringify({ items: this.items, color: this.color.name }));
    } catch (e) {}
  };
  Editor.prototype.restore = function () {
    var self = this;
    try {
      var d = JSON.parse(sessionStorage.getItem(this.key) || 'null');
      if (!d) return;
      this.items = (d.items || []).filter(function (it) { return self.mai(it.mai); }).slice(0, this.cfg.max);
      var c = this.cfg.colors.filter(function (x) { return x.name === d.color; })[0];
      if (c) this.color = c;
    } catch (e) {}
  };

  /* ---------- Controles del panel ---------- */
  Editor.prototype.bindUI = function () {
    var self = this, r = this.root;

    r.querySelectorAll('[data-mp-add]').forEach(function (b) {
      b.addEventListener('click', function () { self.add(b.getAttribute('data-mp-add')); });
    });
    if (this.empty) this.empty.addEventListener('click', function () { self.add(self.cfg.mais[0].id); });

    r.querySelectorAll('[data-mp-side]').forEach(function (b) {
      b.addEventListener('click', function () {
        var s = b.getAttribute('data-mp-side');
        if (s === self.side) return;
        self.side = s;
        self.selected = null;
        self.applySide();
        self.render();
      });
    });
    r.querySelectorAll('[data-mp-color]').forEach(function (b) {
      b.addEventListener('click', function () {
        self.color = self.cfg.colors.filter(function (c) { return c.name === b.getAttribute('data-mp-color'); })[0];
        self.applyColor();
        self.save();
      });
    });
    if (this.sizeInput) {
      this.sizeInput.addEventListener('input', function () {
        var it = self.current(); if (!it) return;
        it.w = clamp(parseFloat(self.sizeInput.value), MIN_W, MAX_W);
        self.fit(it); self.place(it); self.updateTools();
      });
      this.sizeInput.addEventListener('change', function () { self.save(); });
    }
    r.querySelectorAll('[data-mp-act]').forEach(function (b) {
      b.addEventListener('click', function () { self.action(b.getAttribute('data-mp-act')); });
    });
    if (this.reset) this.reset.addEventListener('click', function () { self.clearAll(); });
    if (this.undoBtn) this.undoBtn.addEventListener('click', function () { self.undo(); });

    r.querySelectorAll('input[name="id"]').forEach(function (i) {
      i.addEventListener('change', function () { self.updateCTA(); });
    });
    if (this.form) this.form.addEventListener('submit', function (e) { e.preventDefault(); self.addToCart(); });

    var again = r.querySelector('[data-mp-again]');
    if (again) again.addEventListener('click', function () {
      self.items = []; self.selected = null; self.side = 'frente';
      self.applySide(); self.render(); self.save();
      self.done.hidden = true; self.form.hidden = false;
      self.root.querySelector('[data-mp-add]').focus();
    });

    var dl = r.querySelector('[data-mp-download]');
    if (dl) dl.addEventListener('click', function () { self.download(); });
  };

  /* ---------- Gestos sobre el escenario ---------- */
  Editor.prototype.bindStage = function () {
    var self = this, stage = this.stage;

    function pts() {
      var ids = Object.keys(self.ptrs);
      return [self.ptrs[ids[0]], self.ptrs[ids[1]]];
    }

    stage.addEventListener('pointerdown', function (e) {
      if (e.button > 0) return;
      if (e.target.closest('[data-h="del"], [data-mp-empty], [data-mp-toast]')) return;
      self.ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      var n = Object.keys(self.ptrs).length;

      if (n === 1) {
        var node = e.target.closest('.mp-item');
        if (!node) { self.g = { mode: 'bg', x: e.clientX, y: e.clientY }; return; }
        var it = self.byId(node.getAttribute('data-id'));
        if (self.selected !== it.id) { self.selected = it.id; self.render(); }
        var box = self.area.getBoundingClientRect();
        var cx = box.left + it.x * box.width, cy = box.top + it.y * box.height;
        var h = e.target.getAttribute('data-h');
        self.g = {
          mode: h === 'scale' ? 'scale' : (h === 'rotate' ? 'rotate' : 'move'),
          it: it, box: box, cx: cx, cy: cy, px: e.clientX, py: e.clientY,
          x: it.x, y: it.y, w: it.w, rot: it.rot,
          d0: Math.max(Math.hypot(e.clientX - cx, e.clientY - cy), 1),
          a0: Math.atan2(e.clientY - cy, e.clientX - cx)
        };
        e.preventDefault();
      } else if (n === 2) {
        var target = self.current();
        if (!target) {
          var n2 = e.target.closest('.mp-item');
          if (n2) { self.selected = n2.getAttribute('data-id'); self.render(); target = self.current(); }
        }
        if (!target) { self.g = null; return; }
        var p = pts();
        self.g = {
          mode: 'pinch', it: target, w: target.w, rot: target.rot,
          d0: Math.max(Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), 1),
          a0: Math.atan2(p[1].y - p[0].y, p[1].x - p[0].x)
        };
      }
    });

    stage.addEventListener('pointermove', function (e) {
      if (!self.ptrs[e.pointerId]) return;
      self.ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
      var g = self.g; if (!g || g.mode === 'bg') return;
      var it = g.it;
      if (g.mode === 'move') {
        it.x = g.x + (e.clientX - g.px) / g.box.width;
        it.y = g.y + (e.clientY - g.py) / g.box.height;
        var snapped = Math.abs(it.x - 0.5) < SNAP_X;
        if (snapped) it.x = 0.5;
        self.area.classList.toggle('is-snap', snapped);
      } else if (g.mode === 'scale') {
        it.w = g.w * Math.hypot(e.clientX - g.cx, e.clientY - g.cy) / g.d0;
      } else if (g.mode === 'rotate') {
        var a = Math.atan2(e.clientY - g.cy, e.clientX - g.cx);
        it.rot = snapRot(g.rot + (a - g.a0) * 180 / Math.PI);
      } else if (g.mode === 'pinch') {
        if (Object.keys(self.ptrs).length < 2) return;
        var p = pts();
        it.w = g.w * Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / g.d0;
        it.rot = snapRot(g.rot + (Math.atan2(p[1].y - p[0].y, p[1].x - p[0].x) - g.a0) * 180 / Math.PI);
      }
      self.fit(it); self.place(it); self.updateTools();
    });

    function end(e) {
      if (!self.ptrs[e.pointerId]) return;
      delete self.ptrs[e.pointerId];
      var left = Object.keys(self.ptrs).length;
      var g = self.g;
      if (g && g.mode === 'pinch' && left < 2) self.g = null;
      if (left === 0) {
        if (g && g.mode === 'bg' && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 8) {
          self.selected = null;
        }
        self.g = null;
        self.area.classList.remove('is-snap');
        self.render(); self.save();
        var node = self.selected && self.nodes[self.selected];
        if (node && e.pointerType === 'mouse') node.focus({ preventScroll: true });
      }
    }
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  };

  Editor.prototype.bindItemKeys = function (el, id) {
    var self = this;
    el.addEventListener('focus', function () {
      if (self.selected !== id) { self.selected = id; self.render(); }
    });
    el.addEventListener('keydown', function (e) {
      var it = self.byId(id); if (!it) return;
      var k = e.key, used = true, step = e.shiftKey ? STEP * 4 : STEP;
      if (k === 'ArrowLeft') it.x -= step; else if (k === 'ArrowRight') it.x += step;
      else if (k === 'ArrowUp') it.y -= step; else if (k === 'ArrowDown') it.y += step;
      else if (k === '+' || k === '=') it.w += STEP; else if (k === '-') it.w -= STEP;
      else if (k === 'r' || k === 'R') it.rot = normRot(it.rot + (e.shiftKey ? -15 : 15));
      else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); self.action('delete'); return; }
      else used = false;
      if (!used) return;
      e.preventDefault();
      self.fit(it); self.place(it); self.updateTools(); self.save();
      self.announce(self.mai(it.mai).name + ', ' + self.sizeText(it) + (it.rot ? ', girado ' + Math.round(it.rot) + '°' : ''));
    });
  };

  /* ---------- Acciones ---------- */
  Editor.prototype.add = function (maiId) {
    if (this.items.length >= this.cfg.max) {
      this.notify('Ya van ' + this.cfg.max + ' MAIs: no caben más en el green.');
      return;
    }
    var n = this.sideItems().length;
    var it = { id: uid(), mai: maiId, side: this.side, x: 0.5, y: 0.3 + (n % 3) * 0.2, w: 0.42, rot: 0 };
    this.fit(it);
    this.items.push(it);
    this.selected = it.id;
    this.render(); this.save();
    this.notify(this.mai(maiId).name + ' ya está en la cancha. Muévelo a tu gusto.');
  };

  Editor.prototype.action = function (act) {
    var it = this.current(); if (!it) return;
    var name = this.mai(it.mai).name;
    if (act === 'delete') {
      var idx = this.items.indexOf(it);
      this.snapshot('Quitaste a ' + name + '.');
      this.items.splice(idx, 1);
      var rest = this.sideItems();
      this.selected = rest.length ? rest[rest.length - 1].id : null;
      this.render(); this.save();
      var next = this.selected && this.nodes[this.selected];
      (next || this.root.querySelector('[data-mp-add]')).focus({ preventScroll: true });
      return;
    }
    if (act === 'rot-l') it.rot = normRot(it.rot - 15);
    if (act === 'rot-r') it.rot = normRot(it.rot + 15);
    if (act === 'straight') it.rot = 0;
    if (act === 'center') { it.x = 0.5; it.y = 0.5; }
    if (act === 'front') { this.items.splice(this.items.indexOf(it), 1); this.items.push(it); }
    if (act === 'dup') {
      if (this.items.length >= this.cfg.max) { this.notify('Ya van ' + this.cfg.max + ' MAIs: no caben más en el green.'); return; }
      var c = clone(it); c.id = uid(); c.x += 0.06; c.y += 0.06;
      this.fit(c); this.items.push(c); this.selected = c.id;
      this.notify('Otro ' + name + ' a la cancha.');
    }
    this.fit(this.current()); this.render(); this.save();
  };

  Editor.prototype.clearAll = function () {
    if (!this.items.length) return;
    this.snapshot('Cancha limpia.');
    this.items = []; this.selected = null;
    this.render(); this.save();
  };

  Editor.prototype.snapshot = function (msg) {
    this.undoState = { items: clone(this.items), selected: this.selected, side: this.side };
    this.notify(msg, true);
  };
  Editor.prototype.undo = function () {
    if (!this.undoState) return;
    this.items = this.undoState.items; this.selected = this.undoState.selected; this.side = this.undoState.side;
    this.undoState = null;
    this.applySide(true); this.render(); this.save();
    this.hideToast();
    var n = this.selected && this.nodes[this.selected]; if (n) n.focus({ preventScroll: true });
  };

  // Mantiene el MAI dentro del área (por su centro y su tamaño)
  Editor.prototype.fit = function (it) {
    if (!it) return;
    var ar = this.cfg.area.h / this.cfg.area.w;
    var m = this.mai(it.mai);
    it.w = clamp(it.w, MIN_W, MAX_W);
    var hFrac = (it.w * m.ratio) / ar;
    if (hFrac > 1) { it.w = ar / m.ratio; hFrac = 1; }
    it.x = clamp(it.x, it.w / 2, 1 - it.w / 2);
    it.y = clamp(it.y, hFrac / 2, 1 - hFrac / 2);
  };

  /* ---------- Avisos ---------- */
  Editor.prototype.notify = function (msg, withUndo) {
    var self = this;
    if (!this.toast) return;
    this.toastText.textContent = msg;
    this.undoBtn.hidden = !withUndo;
    this.toast.hidden = false;
    clearTimeout(this.toastT);
    this.toastT = setTimeout(function () { self.hideToast(); }, withUndo ? 6000 : 3200);
  };
  Editor.prototype.hideToast = function () { if (this.toast) this.toast.hidden = true; };
  Editor.prototype.announce = function (msg) {
    var self = this;
    clearTimeout(this.liveT);
    this.liveT = setTimeout(function () { if (self.live) self.live.textContent = msg; }, 450);
  };
  Editor.prototype.say = function (msg) { if (this.status) this.status.textContent = msg; };

  /* ---------- Render ---------- */
  Editor.prototype.applyColor = function () {
    var c = this.color;
    this.root.style.setProperty('--mp-tee', c.hex);
    this.root.style.setProperty('--mp-tee-line', c.dark ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.14)');
    this.root.toggleAttribute('data-dark', !!c.dark);
    this.root.querySelectorAll('[data-mp-color]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mp-color') === c.name ? 'true' : 'false');
    });
    var lbl = this.root.querySelector('[data-mp-color-name]');
    if (lbl) lbl.textContent = c.name;
  };

  Editor.prototype.applySide = function (quiet) {
    var s = this.side, stage = this.stage;
    this.root.setAttribute('data-side', s);
    this.root.querySelectorAll('[data-mp-side]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mp-side') === s ? 'true' : 'false');
    });
    if (this.sideTag) this.sideTag.textContent = s === 'frente' ? 'Frente' : 'Espalda';
    if (!quiet) {
      stage.classList.remove('is-flipping');
      void stage.offsetWidth;
      stage.classList.add('is-flipping');
    }
  };

  Editor.prototype.place = function (it) {
    var el = this.nodes[it.id]; if (!el) return;
    el.style.left = (it.x * 100) + '%';
    el.style.top = (it.y * 100) + '%';
    el.style.width = (it.w * 100) + '%';
    el.style.transform = 'translate(-50%,-50%) rotate(' + it.rot + 'deg)';
  };

  Editor.prototype.makeNode = function (it) {
    var m = this.mai(it.mai);
    var el = document.createElement('div');
    el.className = 'mp-item';
    el.tabIndex = 0;
    el.setAttribute('data-id', it.id);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-roledescription', 'MAI colocado');
    if (this.keysId) el.setAttribute('aria-describedby', this.keysId);
    el.innerHTML = '<img src="' + m.src + '" alt="" draggable="false">' +
      '<span class="mp-rot" data-h="rotate" aria-hidden="true"></span>' +
      '<span class="mp-handle" data-h="scale" aria-hidden="true"></span>' +
      '<button type="button" class="mp-x" data-h="del" tabindex="-1" aria-label="Quitar ' + m.name + '">' +
      '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>';
    var self = this, id = it.id;
    el.querySelector('[data-h="del"]').addEventListener('click', function (e) {
      e.stopPropagation(); self.selected = id; self.action('delete');
    });
    this.bindItemKeys(el, id);
    return el;
  };

  Editor.prototype.render = function () {
    var self = this, keep = {};
    this.sideItems().forEach(function (it) {
      var el = self.nodes[it.id] || (self.nodes[it.id] = self.makeNode(it));
      if (el.parentNode !== self.area) self.area.appendChild(el);
      el.style.zIndex = 2 + self.items.indexOf(it);
      el.classList.toggle('is-selected', it.id === self.selected);
      el.setAttribute('aria-label', self.mai(it.mai).name + ', ' + self.sizeText(it));
      self.place(it);
      keep[it.id] = true;
    });
    Object.keys(this.nodes).forEach(function (id) {
      if (!keep[id]) { self.nodes[id].remove(); if (!self.byId(id)) delete self.nodes[id]; }
    });

    if (this.empty) this.empty.hidden = this.sideItems().length > 0;
    this.updateTools();

    var total = this.items.length, max = this.cfg.max;
    var f = this.items.filter(function (i) { return i.side === 'frente'; }).length;
    if (this.count) this.count.textContent = total + ' de ' + max + ' MAIs · Frente ' + f + ' · Espalda ' + (total - f);
    if (this.reset) this.reset.hidden = total === 0;
    this.root.querySelectorAll('[data-mp-add]').forEach(function (b) {
      b.setAttribute('aria-disabled', total >= max ? 'true' : 'false');
    });
    this.root.querySelectorAll('[data-mp-side]').forEach(function (btn) {
      var s = btn.getAttribute('data-mp-side');
      var n = self.items.filter(function (i) { return i.side === s; }).length;
      var badge = btn.querySelector('[data-mp-side-count]');
      if (badge) badge.textContent = n ? n : '';
    });
    this.updateCTA();
  };

  Editor.prototype.updateTools = function () {
    var cur = this.current();
    if (this.tools) this.tools.hidden = !cur;
    if (this.barHint) this.barHint.hidden = !!cur;
    if (!cur) return;
    if (this.sizeInput && document.activeElement !== this.sizeInput) this.sizeInput.value = cur.w.toFixed(2);
    if (this.sizeCm) this.sizeCm.textContent = this.sizeText(cur);
    var straight = this.root.querySelector('[data-mp-act="straight"]');
    if (straight) straight.hidden = Math.round(cur.rot) === 0;
    var front = this.root.querySelector('[data-mp-act="front"]');
    if (front) front.hidden = this.sideItems().length < 2;
  };

  /* ---------- Carrito ---------- */
  Editor.prototype.variant = function () {
    var r = this.root.querySelector('input[name="id"]:checked');
    if (!r) return null;
    var id = parseInt(r.value, 10);
    return this.cfg.variants.filter(function (v) { return v.id === id; })[0] || null;
  };

  Editor.prototype.updateCTA = function () {
    var b = this.submit; if (!b || this.busy) return;
    var v = this.variant();
    if (v && this.price) this.price.textContent = v.price;
    if (!this.cfg.variants.length) { b.disabled = true; b.textContent = 'Muy pronto'; return; }
    if (!this.items.length) { b.disabled = true; b.textContent = 'Agrega un MAI para seguir'; return; }
    if (!v) { b.disabled = true; b.textContent = 'Elige tu talla'; return; }
    b.disabled = false;
    b.textContent = 'Agregar al carrito · ' + v.price;
  };

  Editor.prototype.summary = function () {
    var self = this;
    return ['frente', 'espalda'].map(function (s) {
      var list = self.items.filter(function (i) { return i.side === s; }).map(function (i) {
        return self.mai(i.mai).name + ' ' + self.sizeText(i);
      });
      return (s === 'frente' ? 'Frente: ' : 'Espalda: ') + (list.length ? list.join(', ') : '—');
    }).join(' · ');
  };

  Editor.prototype.spec = function () {
    var a = this.cfg.area;
    return {
      v: 1, prenda: this.color.name, area_cm: [a.cmW, a.cmH],
      mais: this.items.map(function (i) {
        return { mai: i.mai, lado: i.side,
          centro_cm: [+(i.x * a.cmW).toFixed(1), +(i.y * a.cmH).toFixed(1)],
          ancho_cm: +(i.w * a.cmW).toFixed(1), giro: Math.round(i.rot) };
      })
    };
  };

  Editor.prototype.addToCart = function () {
    var self = this, b = this.submit, v = this.variant();
    if (!v || !this.items.length || this.busy) return;
    this.busy = true;
    b.disabled = true; b.setAttribute('aria-busy', 'true'); b.textContent = 'Agregando…';
    this.say('');
    var body = {
      id: v.id, quantity: 1,
      properties: {
        'Personalizado': this.summary(),
        'Color prenda': this.color.name,
        '_diseno': JSON.stringify(this.spec())
      }
    };
    fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j.description || j.message || '');
          return j;
        });
      })
      .then(function () {
        self.form.hidden = true;
        self.done.hidden = false;
        self.done.focus({ preventScroll: false });
        try { sessionStorage.removeItem(self.key); } catch (e) {}
        document.body.dispatchEvent(new CustomEvent('baseline:modalcart:afteradditem'));
      })
      .catch(function (err) {
        var why = err && err.message ? err.message : 'Revisa tu conexión e intenta otra vez.';
        self.say('No se pudo agregar al carrito. ' + why);
      })
      .then(function () {
        self.busy = false;
        b.removeAttribute('aria-busy');
        self.updateCTA();
      });
  };

  /* ---------- Archivo de impresión (solo en el editor del tema) ---------- */
  Editor.prototype.loadPrint = function (m) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = function () { resolve({ img: im, hi: !!m.print }); };
      im.onerror = function () { resolve(null); };
      im.src = m.print || m.src;
    });
  };

  Editor.prototype.download = function () {
    var self = this, a = this.cfg.area, dpi = this.cfg.dpi;
    var used = {};
    this.items.forEach(function (i) { used[i.mai] = true; });
    var ids = Object.keys(used);
    Promise.all(ids.map(function (id) { return self.loadPrint(self.mai(id)); })).then(function (res) {
      var imgs = {}, lowRes = false;
      ids.forEach(function (id, k) { imgs[id] = res[k]; if (res[k] && !res[k].hi) lowRes = true; });
      var pxPerCm = dpi / 2.54;
      var W = Math.round(a.cmW * pxPerCm), H = Math.round(a.cmH * pxPerCm);
      var sides = ['frente', 'espalda'].filter(function (s) { return self.items.some(function (i) { return i.side === s; }); });
      sides.forEach(function (s, k) {
        setTimeout(function () {
          var c = document.createElement('canvas'); c.width = W; c.height = H;
          var g = c.getContext('2d');
          self.items.filter(function (i) { return i.side === s; }).forEach(function (i) {
            var m = self.mai(i.mai), src = imgs[i.mai]; if (!src) return;
            var w = i.w * W, h = w * m.ratio;
            g.save(); g.translate(i.x * W, i.y * H); g.rotate(i.rot * Math.PI / 180);
            g.drawImage(src.img, -w / 2, -h / 2, w, h); g.restore();
          });
          var link = document.createElement('a');
          link.download = 'maistros-' + s + '-' + a.cmW + 'x' + a.cmH + 'cm-' + dpi + 'dpi.png';
          link.href = c.toDataURL('image/png');
          link.click();
        }, k * 700);
      });
      self.say('Se descargaron ' + sides.length + ' archivo' + (sides.length === 1 ? '' : 's') + '.' +
        (lowRes ? ' Ojo: falta la imagen de alta resolución de algún MAI, la impresión puede salir borrosa.' : ''));
    });
  };

  function init(scope) {
    (scope || document).querySelectorAll('[data-mai-personaliza]').forEach(function (r) {
      if (!r.__mp) r.__mp = new Editor(r);
    });
  }
  window.MaiPersonaliza = { init: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(); });
  else init();
  document.addEventListener('shopify:section:load', function (e) { init(e.target); });
})();
