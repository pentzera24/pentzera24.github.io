// ---------- Settings ----------
const COLORS = ["#3b5ea8", "#a8692a", "#6a3f8f", "#5c7f2e", "#b9527c"]; // communities 0–4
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
      if (!map.has(id)) map.set(id, { id, source: byId.get(m.source), target: byId.get(m.target), count: 0 });
      map.get(id).count += m.F + m.M + m.U;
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

  const linkG = svg.append("g"), nodeG = svg.append("g"), labelG = svg.append("g");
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

  function linkPath(d) {
    const sx = d.source.x, sy = d.source.y, tx = d.target.x, ty = d.target.y;
    const mx = (sx + tx) / 2 - (ty - sy) * 0.15;   // bend the line so A→B and B→A don't overlap
    const my = (sy + ty) / 2 + (tx - sx) * 0.15;
    const len = Math.hypot(tx - mx, ty - my) || 1;
    const back = radius(d.target) + 2;              // stop the arrow at the circle's edge
    const ex = tx - (tx - mx) / len * back;
    const ey = ty - (ty - my) / len * back;
    return `M${sx},${sy} Q${mx},${my} ${ex},${ey}`;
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
      `${fmt(movesInPeriod(key))} author moves shown`);
  }

  // ---------- Hover details ----------
  const tip = d3.select("body").append("div").attr("class", "tooltip");

  node.on("mouseover", (event, d) => {
      const t = current === "all" ? { in: d.in, out: d.out } : d.traffic[current];
      const net = t.in - t.out;
      const role = net < 0 ? " (launchpad)" : net > 0 ? " (destination)" : "";
      const p = PERIODS.find(p => p.key === current);
      tip.style("opacity", 1).html(
        `<strong>${d.id}</strong><br>` +
        `${d.location} · ${d.first_year}–${d.last_year} · Community ${d.community}<br>` +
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
      tip.style("opacity", 0);
      link.classed("faded outgoing incoming", false).attr("marker-end", null);
      node.classed("faded", false);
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
      (c < 5 ? `Community ${c}` : "Smaller communities"));
  });
  legend.append("span").attr("class", "legend-note").html(
    "Circle size = author traffic in the selected period · Hover a publisher: solid lines = authors leaving, " +
    "dashed = authors arriving · Drag to move · Faded circles were not active that decade");

}).catch(err => {
  d3.select("#status").text("Could not load data: " + err);
  console.error(err);
});