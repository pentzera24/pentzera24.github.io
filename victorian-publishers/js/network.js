// ---------- Settings ----------
const COLORS = ["#3b5ea8", "#a8692a", "#6a3f8f", "#5c7f2e", "#b9527c"]; // communities 0–4
const NAMES = ["Three-Decker Library Fiction", "New Firms of the 1890s", "Religious and Prize-Book Publishers", "Cheap Popular Fiction", "Catholic and High Church Publishers"];
const OTHER = "#9a8f80";                                                 // smaller communities
const color = c => COLORS[c] || OTHER;

const width = 1000, height = 800, pad = 60;

const PERIODS = [
  { key: "all", label: "All years" },
  { key: 1840,  label: "1837–49" },
  { key: 1850,  label: "1850s" },
  { key: 1860,  label: "1860s" },
  { key: 1870,  label: "1870s" },
  { key: 1880,  label: "1880s" },
  { key: 1890,  label: "1890–1901" }
];

// ---------- Load the data ----------
Promise.all([
  d3.json("data/publishers.json"),
  d3.json("data/moves_by_decade.json")
]).then(([publishers, moves]) => {
  d3.select("#status").remove();
  const byId = new Map(publishers.map(d => [d.id, d]));
  const fmt = d3.format(",");

  // Author traffic for each publisher in each decade (among publishers shown)
  publishers.forEach(d => {
    d.traffic = {};
    PERIODS.slice(1).forEach(p => d.traffic[p.key] = { in: 0, out: 0 });
  });
  moves.forEach(m => {
    const n = m.F + m.M + m.U;
    byId.get(m.source).traffic[m.decade].out += n;
    byId.get(m.target).traffic[m.decade].in += n;
  });
  const traf = (d, key) => d.traffic[key].in + d.traffic[key].out;

  // The arrows for each period (all years: 3+ authors; single decade: 2+ authors)
  function linksFor(key) {
    const map = new Map();
    moves.forEach(m => {
      if (key !== "all" && m.decade !== key) return;
      const id = m.source + "→" + m.target;
      if (!map.has(id)) map.set(id, { id, source: byId.get(m.source), target: byId.get(m.target), count: 0, F: 0, M: 0, U: 0 });
      const l = map.get(id);
      l.count += m.F + m.M + m.U; l.F += m.F; l.M += m.M; l.U += m.U;
    });
    return [...map.values()].filter(l => l.count >= (key === "all" ? 3 : 2));
  }
  const linksByPeriod = new Map(PERIODS.map(p => [p.key, linksFor(p.key)]));
  const movesInPeriod = key => d3.sum(moves.filter(m => key === "all" || m.decade === key), m => m.F + m.M + m.U);

  // Spread out the crowded center (pushes inner dots outward, keeps the overall shape)
  const cx = d3.mean(publishers, d => d.x), cy = d3.mean(publishers, d => d.y);
  const maxD = d3.max(publishers, d => Math.hypot(d.x - cx, d.y - cy));
  publishers.forEach(d => {
    const dx = d.x - cx, dy = d.y - cy, dist = Math.hypot(dx, dy) || 1e-9;
    const k = Math.pow(dist / maxD, 0.6) * maxD / dist;
    d.x = cx + dx * k; d.y = cy + dy * k;
  });

  // Turn the saved positions into screen positions (same scale both ways, centered)
  const [x0, x1] = d3.extent(publishers, d => d.x), [y0, y1] = d3.extent(publishers, d => d.y);
  const s = Math.min((width - 2 * pad) / (x1 - x0), (height - 2 * pad) / (y1 - y0));
  const offX = (width - s * (x1 - x0)) / 2, offY = (height - s * (y1 - y0)) / 2;
  publishers.forEach(d => {
    d.homeX = offX + s * (d.x - x0); d.homeY = offY + s * (d.y - y0);
    d.x = d.homeX; d.y = d.homeY;
  });

  // Circle size: all years = total traffic; a decade = that decade's traffic
  const rAll = d3.scaleSqrt().domain([0, d3.max(publishers, d => d.total)]).range([3, 24]);
  const rDec = d3.scaleSqrt()
    .domain([0, d3.max(publishers, d => d3.max(PERIODS.slice(1), p => traf(d, p.key)))])
    .range([3, 24]);

  let current = "all";
  const radius = d => current === "all" ? rAll(d.total) : rDec(traf(d, current));
  const isActive = d => current === "all" || d.decades.includes(current);

  // ---------- Drawing area ----------
  const svg = d3.select("#network").append("svg").attr("viewBox", [0, 0, width, height]);

  svg.append("defs").append("marker")
    .attr("id", "arrow").attr("viewBox", "0 -4 8 8")
    .attr("refX", 8).attr("refY", 0)
    .attr("markerWidth", 7).attr("markerHeight", 7)
    .attr("markerUnits", "userSpaceOnUse").attr("orient", "auto")
    .append("path").attr("d", "M0,-4L8,0L0,4").attr("fill", "#6b5a4e");

  const linkG = svg.append("g"), dotG = svg.append("g"), nodeG = svg.append("g"), labelG = svg.append("g");
  let link = linkG.selectAll("path");
  let label = labelG.selectAll("text");
  let neighbors = new Map();

  const node = nodeG.selectAll("circle").data(publishers).join("circle")
    .attr("class", "node")
    .attr("r", radius)
    .attr("fill", d => color(d.community));

  // ---------- Physics: magnets and rubber bands ----------
  const sim = d3.forceSimulation(publishers)
    .force("x", d3.forceX(d => d.homeX).strength(0.08))      // pull back toward saved spot
    .force("y", d3.forceY(d => d.homeY).strength(0.08))
    .force("charge", d3.forceManyBody().strength(-70))        // nodes push apart
    .force("collide", d3.forceCollide(d => radius(d) + 6))    // no overlapping circles
    .on("tick", ticked);

  node.call(d3.drag()
    .on("start", (e, d) => { if (!e.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
    .on("drag",  (e, d) => { d.fx = e.x; d.fy = e.y; })
    .on("end",   (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = null; d.fy = null; }));

  function curve(d) {
    const sx = d.source.x, sy = d.source.y, tx = d.target.x, ty = d.target.y;
    const mx = (sx + tx) / 2 - (ty - sy) * 0.15;   // bend the line so A→B and B→A don't overlap
    const my = (sy + ty) / 2 + (tx - sx) * 0.15;
    const len = Math.hypot(tx - mx, ty - my) || 1;
    const back = radius(d.target) + 2;              // stop the arrow at the circle's edge
    return { sx, sy, mx, my, ex: tx - (tx - mx) / len * back, ey: ty - (ty - my) / len * back };
  }
  function linkPath(d) {
    const c = curve(d);
    return `M${c.sx},${c.sy} Q${c.mx},${c.my} ${c.ex},${c.ey}`;
  }

  function ticked() {
    publishers.forEach(d => {                       // keep every dot inside the frame
      const m = radius(d) + 4;
      d.x = Math.max(m, Math.min(width - m, d.x));
      d.y = Math.max(m + 14, Math.min(height - m, d.y));
    });
    link.attr("d", linkPath);
    node.attr("cx", d => d.x).attr("cy", d => d.y);
    label.attr("x", d => d.x).attr("y", d => d.y - radius(d) - 4);
  }

  // ---------- Switch decades ----------
  function update(key) {
    current = key;
    dots = [];
    const L = linksByPeriod.get(key);

    link = linkG.selectAll("path").data(L, d => d.id).join(
        enter => enter.append("path").attr("class", "link").attr("opacity", 0)
                      .call(e => e.transition().duration(600).attr("opacity", 1)),
        upd => upd,
        exit => exit.transition().duration(400).attr("opacity", 0).remove())
      .attr("stroke-width", d => Math.sqrt(d.count) * (key === "all" ? 0.45 : 0.7));

    neighbors = new Map(publishers.map(d => [d, new Set()]));
    L.forEach(l => { neighbors.get(l.source).add(l.target); neighbors.get(l.target).add(l.source); });

    node.classed("inactive", d => !isActive(d))
      .transition().duration(600).attr("r", radius);

    const top = publishers.filter(isActive).sort((a, b) => radius(b) - radius(a)).slice(0, 15);
    label = labelG.selectAll("text").data(top, d => d.id).join("text")
      .attr("class", "label").text(d => d.id);

    sim.force("collide").radius(d => radius(d) + 6);
    sim.alpha(0.3).restart();
    ticked();

    const p = PERIODS.find(p => p.key === key);
    d3.select("#decade-caption").html(
      `<strong>${p.label}</strong> · ${publishers.filter(isActive).length} publishers active · ` +
      `${fmt(movesInPeriod(key))} author moves shown` +
      (key === "all" ? " · <em>Choose a decade or press Play to watch authors move</em>" : ""));
  }

  // ---------- Hover details ----------
  const tip = d3.select("body").append("div").attr("class", "tooltip");

  node.on("mouseover", (event, d) => {
      hovered = d;
      const t = current === "all" ? { in: d.in, out: d.out } : d.traffic[current];
      const net = t.in - t.out;
      const role = net < 0 ? " (launchpad)" : net > 0 ? " (destination)" : "";
      const p = PERIODS.find(p => p.key === current);
      tip.style("opacity", 1).html(
        `<strong>${d.id}</strong><br>` +
        `${d.location} · ${d.first_year}–${d.last_year} · ${NAMES[d.community] || "Smaller community"}<br>` +
        `<em>${p.label}:</em> authors left ${t.out} · arrived ${t.in}<br>` +
        `Net: ${net > 0 ? "+" : ""}${net}${role}`);
      link.classed("faded", l => l.source !== d && l.target !== d)
          .classed("outgoing", l => l.source === d)
          .classed("incoming", l => l.target === d)
          .attr("marker-end", l => (l.source === d || l.target === d) ? "url(#arrow)" : null);
      node.classed("faded", n => n !== d && !neighbors.get(d).has(n));
    })
    .on("mousemove", event => tip.style("left", (event.pageX + 14) + "px").style("top", (event.pageY - 10) + "px"))
    .on("mouseout", () => {
      hovered = null;
      tip.style("opacity", 0);
      link.classed("faded outgoing incoming", false).attr("marker-end", null);
      node.classed("faded", false);
    });

  // ---------- Moving authors ----------
  // Dots travel from the publisher an author left to the one they joined.
  // Dots per second rise with each decade's real number of moves (calm pace).
  let dots = [], hovered = null, dotId = 0, owed = 0;
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const maxDecadeMoves = d3.max(PERIODS.slice(1), p => movesInPeriod(p.key));

  const pickers = new Map(PERIODS.map(p => {
    const L = linksByPeriod.get(p.key);
    let c = 0;
    return [p.key, { L, cum: L.map(l => c += l.count), total: c }];
  }));

  function spawn() {
    const pk = pickers.get(current);
    if (!pk.total) return;
    const l = pk.L[Math.min(d3.bisectRight(pk.cum, Math.random() * pk.total), pk.L.length - 1)];
    const r = Math.random() * l.count;
    const g = r < l.F ? "F" : r < l.F + l.M ? "M" : "U";
    dots.push({ id: dotId++, link: l, g, t0: d3.now(), dur: 2600 + Math.random() * 1200 });
  }

  d3.interval(() => {
    if (current === "all" || reduceMotion || document.hidden) return;
    owed += (3 + 9 * movesInPeriod(current) / maxDecadeMoves) / 10;   // 3–12 dots per second
    while (owed >= 1 && dots.length < 200) { spawn(); owed -= 1; }
    owed = Math.min(owed, 1);
  }, 100);

  d3.timer(() => {
    const now = d3.now();
    dots = dots.filter(p => now - p.t0 < p.dur);
    dotG.selectAll("circle").data(dots, p => p.id)
      .join(enter => enter.append("circle")
        .attr("class", p => "particle " + p.g)
        .attr("r", p => p.g === "U" ? 2 : 3.2))
      .each(function (p) {
        const t = (now - p.t0) / p.dur, c = curve(p.link), u = 1 - t;
        const onHovered = !hovered || p.link.source === hovered || p.link.target === hovered;
        d3.select(this)
          .attr("cx", u * u * c.sx + 2 * u * t * c.mx + t * t * c.ex)
          .attr("cy", u * u * c.sy + 2 * u * t * c.my + t * t * c.ey)
          .attr("opacity", onHovered ? Math.min(1, t * 6, (1 - t) * 6) : 0.08);
      });
  });

  // ---------- Timeline controls ----------
  const slider = d3.select("#decade-slider")
    .attr("min", 0).attr("max", PERIODS.length - 1).attr("step", 1);
  const labels = d3.select("#decade-labels").selectAll("span").data(PERIODS).join("span")
    .text(p => p.label)
    .on("click", (e, p) => { stopPlay(); setIndex(PERIODS.indexOf(p)); });

  function setIndex(i) {
    slider.property("value", i);
    labels.classed("current", (p, j) => j === i);
    update(PERIODS[i].key);
  }
  slider.on("input", function () { stopPlay(); setIndex(+this.value); });

  let timer = null;
  const playBtn = d3.select("#play").on("click", () => timer ? stopPlay() : startPlay());
  function startPlay() {
    let i = +slider.property("value");
    if (i >= PERIODS.length - 1) i = 0;
    playBtn.text("❚❚ Pause");
    setIndex(++i);
    timer = setInterval(() => {
      if (++i >= PERIODS.length) return stopPlay();
      setIndex(i);
    }, 3000);
  }
  function stopPlay() {
    clearInterval(timer); timer = null;
    playBtn.text("▶ Play the decades");
  }

  setIndex(0);

  // ---------- Legend ----------
  const legend = d3.select("#legend");
  const shown = [...new Set(publishers.map(d => Math.min(d.community, 5)))].sort();
  shown.forEach(c => {
    legend.append("span").attr("class", "legend-item").html(
      `<span class="swatch" style="background:${color(c)}"></span>` +
      (c < 5 ? NAMES[c] : "Smaller communities"));
  });

  // Who the moving dots are (original Victorian-style silhouettes)
  const SIL = {
    F: `<svg viewBox="0 0 20 32" class="silhouette"><circle cx="10" cy="5" r="3.2"/><circle cx="12.7" cy="3.1" r="1.7"/>` +
       `<path d="M8.4 8.3h3.2l.9 6h-5z"/><path d="M7.3 14Q4 22 2.4 31.5h15.2Q16 22 12.7 14z"/></svg>`,
    M: `<svg viewBox="0 0 20 32" class="silhouette"><rect x="6.9" y="0" width="6.2" height="4.3"/><rect x="5.4" y="4" width="9.2" height="1.2"/>` +
       `<circle cx="10" cy="7.7" r="2.8"/><path d="M5.6 11h8.8l1.3 11.2H4.3z"/><rect x="6.9" y="22" width="2.5" height="9.5"/><rect x="10.6" y="22" width="2.5" height="9.5"/></svg>`,
    U: `<svg viewBox="0 0 20 32" class="silhouette unknown"><circle cx="10" cy="9" r="3.8"/><path d="M3 31.5Q3 16.5 10 15.5Q17 16.5 17 31.5z"/></svg>`
  };
  const DOT = {
    F: `<svg viewBox="0 0 10 10" class="dot-key"><circle cx="5" cy="5" r="3.2" class="particle F"/></svg>`,
    M: `<svg viewBox="0 0 10 10" class="dot-key"><circle cx="5" cy="5" r="3.2" class="particle M"/></svg>`,
    U: `<svg viewBox="0 0 10 10" class="dot-key"><circle cx="5" cy="5" r="2" class="particle U"/></svg>`
  };
  const authors = legend.append("div").attr("class", "legend-authors");
  [["F", "Women authors"], ["M", "Men authors"], ["U", "Gender unknown"]].forEach(([g, text]) => {
    authors.append("span").attr("class", "author-key").html(SIL[g] + DOT[g] + text);
  });
  legend.append("span").attr("class", "legend-note").html(
    "Circle size = author traffic in the selected period · Hover a publisher: solid lines = authors leaving, " +
    "dashed = authors arriving · Drag to move · Faded circles were not active that decade · " +
    "Moving dots = authors changing publishers (shown for single decades)");

}).catch(err => {
  d3.select("#status").text("Could not load data: " + err);
  console.error(err);
});