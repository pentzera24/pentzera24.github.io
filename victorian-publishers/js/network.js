// ---------- Settings ----------
const COLORS = ["#3b5ea8", "#a8692a", "#6a3f8f", "#5c7f2e", "#b9527c"]; // communities 0–4
const OTHER = "#9a8f80";                                                 // smaller communities
const color = c => COLORS[c] || OTHER;

const width = 1000, height = 800, pad = 60;

// ---------- Load the data ----------
Promise.all([
  d3.json("data/publishers.json"),
  d3.json("data/moves_by_decade.json")
]).then(([publishers, moves]) => {
  d3.select("#status").remove();

  // Combine all decades into one arrow per publisher pair
  const linkMap = new Map();
  moves.forEach(m => {
    const key = m.source + "→" + m.target;
    if (!linkMap.has(key)) linkMap.set(key, { source: m.source, target: m.target, count: 0 });
    linkMap.get(key).count += m.F + m.M + m.U;
  });
  const byId = new Map(publishers.map(d => [d.id, d]));
  const links = [...linkMap.values()]
    .filter(l => l.count >= 3)                       // only connections of 3+ authors
    .map(l => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) }));

  // Each publisher's neighbors (for highlighting on hover)
  const neighbors = new Map(publishers.map(d => [d, new Set()]));
  links.forEach(l => { neighbors.get(l.source).add(l.target); neighbors.get(l.target).add(l.source); });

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

  const r = d3.scaleSqrt().domain([0, d3.max(publishers, d => d.total)]).range([3, 24]);

  // ---------- Drawing area ----------
  const svg = d3.select("#network").append("svg").attr("viewBox", [0, 0, width, height]);

  svg.append("defs").append("marker")
    .attr("id", "arrow").attr("viewBox", "0 -4 8 8")
    .attr("refX", 8).attr("refY", 0)
    .attr("markerWidth", 7).attr("markerHeight", 7)
    .attr("markerUnits", "userSpaceOnUse").attr("orient", "auto")
    .append("path").attr("d", "M0,-4L8,0L0,4").attr("fill", "#6b5a4e");

  const link = svg.append("g").selectAll("path").data(links).join("path")
    .attr("class", "link")
    .attr("stroke-width", d => Math.sqrt(d.count) * 0.45);

  const node = svg.append("g").selectAll("circle").data(publishers).join("circle")
    .attr("class", "node")
    .attr("r", d => r(d.total))
    .attr("fill", d => color(d.community));

  const top15 = new Set([...publishers].sort((a, b) => b.total - a.total).slice(0, 15));
  const label = svg.append("g").selectAll("text").data(publishers.filter(d => top15.has(d))).join("text")
    .attr("class", "label")
    .text(d => d.id);

  // ---------- Physics: magnets and rubber bands ----------
  const sim = d3.forceSimulation(publishers)
    .force("x", d3.forceX(d => d.homeX).strength(0.08))      // pull back toward saved spot
    .force("y", d3.forceY(d => d.homeY).strength(0.08))
    .force("charge", d3.forceManyBody().strength(-70))        // nodes push apart
    .force("collide", d3.forceCollide(d => r(d.total) + 6))   // no overlapping circles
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
    const back = r(d.target.total) + 2;             // stop the arrow at the circle's edge
    const ex = tx - (tx - mx) / len * back;
    const ey = ty - (ty - my) / len * back;
    return `M${sx},${sy} Q${mx},${my} ${ex},${ey}`;
  }

  function ticked() {
    publishers.forEach(d => {                       // keep every dot inside the frame
      const m = r(d.total) + 4;
      d.x = Math.max(m, Math.min(width - m, d.x));
      d.y = Math.max(m + 14, Math.min(height - m, d.y));
    });
    link.attr("d", linkPath);
    node.attr("cx", d => d.x).attr("cy", d => d.y);
    label.attr("x", d => d.x).attr("y", d => d.y - r(d.total) - 4);
  }

  // ---------- Hover details ----------
  const tip = d3.select("body").append("div").attr("class", "tooltip");

  node.on("mouseover", (event, d) => {
      const role = d.net < 0 ? " (launchpad)" : d.net > 0 ? " (destination)" : "";
      tip.style("opacity", 1).html(
        `<strong>${d.id}</strong><br>` +
        `${d.location} · ${d.first_year}–${d.last_year}<br>` +
        `Community ${d.community}<br>` +
        `Authors left: ${d.out} · arrived: ${d.in}<br>` +
        `Net: ${d.net > 0 ? "+" : ""}${d.net}${role}`);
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

  // ---------- Legend ----------
  const legend = d3.select("#legend");
  const shown = [...new Set(publishers.map(d => Math.min(d.community, 5)))].sort();
  shown.forEach(c => {
    legend.append("span").attr("class", "legend-item").html(
      `<span class="swatch" style="background:${color(c)}"></span>` +
      (c < 5 ? `Community ${c}` : "Smaller communities"));
  });
  legend.append("span").attr("class", "legend-note").html(
    "Circle size = author traffic · Hover a publisher: solid lines = authors leaving, dashed = authors arriving · Drag to move");

}).catch(err => {
  d3.select("#status").text("Could not load data: " + err);
  console.error(err);
});