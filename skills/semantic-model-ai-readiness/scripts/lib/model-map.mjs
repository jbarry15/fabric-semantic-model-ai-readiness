const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const short = value => value.length > 30 ? `${value.slice(0, 29)}...` : value;
const cardinality = value => value === 'one' ? '1' : value === 'many' ? '*' : '?';
const activity = value => value === true ? 'Active' : value === false ? 'Inactive' : 'Activity not returned';
const columnStatus = field => {
  const visibility = field?.metadata?.isHidden === true ? 'hidden'
    : field?.metadata?.isHidden === false ? 'visible' : 'visibility not returned';
  return `${field?.metadata?.dataType || 'Type not returned'} · ${visibility}`;
};
const compactColumnStatus = status => status.replace('Type not returned', 'type ?')
  .replace('visibility not returned', 'visibility ?');

export function renderModelMap(model, index) {
  const evidence = model.reviewEvidence ?? [];
  const nodes = evidence.filter(item => item.kind === 'table').map(item => ({ ...item }));
  if (!nodes.length) return '<p class="map-unavailable">A relationship diagram is not available because no table metadata was captured for this model.</p>';
  const edges = evidence.filter(item => item.kind === 'relationship');
  const origins = nodes.filter(n => edges.some(r => r.metadata.fromTable === n.name));
  const related = nodes.filter(n => !origins.includes(n) && edges.some(r => r.metadata.toTable === n.name));
  const disconnected = nodes.filter(n => !origins.includes(n) && !related.includes(n));
  const fields = n => evidence.filter(e => ['column', 'measure'].includes(e.kind) && e.name.startsWith(`${n.name}[`));
  const recommendations = (model.contextualReview?.areas ?? []).flatMap((area, areaIndex) =>
    (area.recommendations ?? []).map((rec, recIndex) => ({
      ...rec, id: `recommendation-${index}-${areaIndex}-${recIndex}`,
    })));
  const issues = item => model.findings.filter(f => f.result === 'issue detected' &&
    f.objects.some(o => item.kind === 'table'
      ? o.name === item.name || o.name.startsWith(`${item.name}[`)
      : o.name === item.name || o.name.startsWith(`${item.name}: `)));
  const citedRecommendations = item => recommendations.filter(rec => rec.evidenceRefs.some(ref => {
    const cited = evidence.find(e => e.ref === ref);
    return cited && (cited.ref === item.ref || (item.kind === 'table'
      && ['column', 'measure'].includes(cited.kind) && cited.name.startsWith(`${item.name}[`)));
  }));
  const linked = item => issues(item).length > 0 || citedRecommendations(item).length > 0;
  const reviewDetails = item => {
    const checks = issues(item);
    const recs = citedRecommendations(item);
    return `<h4>Linked review items</h4><p>Checks name this item; recommendations cite it as supporting evidence. Review the details for context.</p>${checks.map(f => `<article><small>Automated check</small><a class="finding-link" href="#finding-${index}-${escape(f.checkId)}">${escape(f.title)}</a><p>${escape(f.recommendation)}</p></article>`).join('')}${recs.map(rec => `<article><small>Review recommendation</small><a class="finding-link" href="#${escape(rec.id)}">${escape(rec.title)}</a><p>${escape(rec.reason)}</p></article>`).join('') || ''}${checks.length || recs.length ? '' : '<p>No directly linked review items. This is not a readiness verdict.</p>'}`;
  };
  nodes.forEach(n => {
    n.hasReview = linked(n);
    const tableFields = fields(n);
    n.allFields = tableFields;
    const tableColumns = tableFields.filter(field => field.kind === 'column');
    n.measures = tableFields.filter(field => field.kind === 'measure');
    n.disconnectedKind = !disconnected.includes(n) ? null
      : n.metadata.isCalculationGroup === true ? 'Calculation group'
        : n.metadata.isCalculationGroup !== false ? 'Table (type not captured)'
          : n.measures.length && (tableColumns.length === 0 || n.metadata.isHidden === false)
            && tableColumns.every(column => column.metadata.isHidden === true) ? 'Possible measures table' : 'Table';
    n.headerOffset = n.disconnectedKind ? 18 : 0;
    n.keys = [...new Set(edges.flatMap(r => [
      r.metadata.fromTable === n.name ? r.metadata.fromColumn : null,
      r.metadata.toTable === n.name ? r.metadata.toColumn : null,
    ]).filter(Boolean))];
    n.rows = [
      ...n.keys.slice(0, 6).map(name => ({
        kind: 'column', name, status: columnStatus(evidence.find(field =>
          field.kind === 'column' && field.name === `${n.name}[${name}]`)),
      })),
      ...n.measures.slice(0, 3).map(field => ({ kind: 'measure', name: field.name.slice(n.name.length + 1, -1) })),
    ];
    n.moreFields = n.keys.length > 6 || n.measures.length > 3;
    n.h = 88 + n.headerOffset + Math.max(1, n.rows.length) * 19 + (n.moreFields ? 16 : 0)
      + (n.hasReview ? 25 : 0) + (n.allFields.length ? 25 : 0);
  });
  const place = (items, columns, startX, startY) => {
    let y = startY;
    for (let i = 0; i < items.length; i += columns) {
      const row = items.slice(i, i + columns);
      row.forEach((n, j) => { n.x = startX + j * 310; n.y = y; });
      y += Math.max(...row.map(n => n.h)) + 55;
    }
    return y;
  };
  const connected = nodes.filter(n => origins.includes(n) || related.includes(n));
  const degrees = new Map(nodes.map(node => [node.name, 0]));
  const neighbors = new Map(nodes.map(node => [node.name, new Set()]));
  const manyNeighbors = new Map(nodes.map(node => [node.name, new Set()]));
  const cardinalityKnown = new Set();
  for (const edge of edges) {
    const { fromTable, toTable, fromCardinality, toCardinality } = edge.metadata;
    for (const name of new Set([fromTable, toTable])) {
      if (degrees.has(name)) degrees.set(name, degrees.get(name) + 1);
    }
    if (!neighbors.has(fromTable) || !neighbors.has(toTable) || fromTable === toTable) continue;
    neighbors.get(fromTable).add(toTable);
    neighbors.get(toTable).add(fromTable);
    if (fromCardinality === 'many' && (!toCardinality || toCardinality === 'one')) manyNeighbors.get(fromTable).add(toTable);
    if (toCardinality === 'many' && (!fromCardinality || fromCardinality === 'one')) manyNeighbors.get(toTable).add(fromTable);
    if (fromCardinality) cardinalityKnown.add(fromTable);
    if (toCardinality) cardinalityKnown.add(toTable);
  }
  const degree = node => degrees.get(node.name);
  const potentialHubs = connected.filter(node => manyNeighbors.get(node.name).size >= 2
    || (!cardinalityKnown.has(node.name) && neighbors.get(node.name).size >= 3));
  const candidates = potentialHubs.filter(node => !potentialHubs.some(parent =>
    parent !== node && manyNeighbors.get(parent.name).has(node.name)
    && !manyNeighbors.get(node.name).has(parent.name)
    && ![...neighbors.get(parent.name)].some(name => neighbors.get(node.name).has(name))));
  const connectedByName = new Map(connected.map(node => [node.name, node]));
  const visited = new Set(), groups = [];
  for (const node of connected) {
    if (visited.has(node.name)) continue;
    const component = [], queue = [node.name];
    visited.add(node.name);
    for (let i = 0; i < queue.length; i++) {
      component.push(connectedByName.get(queue[i]));
      for (const neighbor of neighbors.get(queue[i])) {
        if (!visited.has(neighbor)) { visited.add(neighbor); queue.push(neighbor); }
      }
    }
    const available = component.filter(item => candidates.includes(item))
      .sort((a, b) => neighbors.get(b.name).size - neighbors.get(a.name).size);
    if (!available.length) available.push(component.reduce((best, item) =>
      neighbors.get(item.name).size > neighbors.get(best.name).size ? item : best));
    const ordered = [available.shift()];
    while (available.length) {
      const last = ordered[ordered.length - 1];
      const affinity = item => [...neighbors.get(item.name)].filter(name => neighbors.get(last.name).has(name)).length
        + Number(neighbors.get(item.name).has(last.name));
      available.sort((a, b) => affinity(b) - affinity(a) || neighbors.get(b.name).size - neighbors.get(a.name).size);
      ordered.push(available.shift());
    }
    const distance = new Map(ordered.map(hub => [hub.name, 0]));
    const frontier = ordered.map(hub => hub.name);
    for (let i = 0; i < frontier.length; i++) {
      for (const neighbor of neighbors.get(frontier[i])) {
        if (!distance.has(neighbor)) {
          distance.set(neighbor, distance.get(frontier[i]) + 1);
          frontier.push(neighbor);
        }
      }
    }
    groups.push({ hubs: ordered, members: component, distance });
  }
  const hubs = groups.flatMap(group => group.hubs);
  const columns = nodes.length === 1 ? 1 : 3;
  const routes = new Map();
  const saved = model.modelMapLayout;
  const positions = Array.isArray(saved?.positions) ? saved.positions : [];
  const byName = new Map(positions.map(position => [position?.name, position]));
  let scale = 1;
  let nativeLayout = saved?.status === 'captured' && positions.length === nodes.length && byName.size === nodes.length
    && nodes.every(node => {
      const position = byName.get(node.name);
      return position && [position.x, position.y].every(value =>
        typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000);
    });
  if (nativeLayout) {
    for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
      const pa = byName.get(a.name), pb = byName.get(b.name);
      const dx = Math.abs(pa.x - pb.x), dy = Math.abs(pa.y - pb.y);
      const upper = pa.y <= pb.y ? a : b;
      scale = Math.max(scale, Math.min(dx ? 295 / dx : Infinity, dy ? (upper.h + 35) / dy : Infinity));
    }
    const xs = positions.map(position => position.x), ys = positions.map(position => position.y);
    nativeLayout = Number.isFinite(scale) && scale <= 20
      && (Math.max(...xs) - Math.min(...xs)) * scale <= 100_000
      && (Math.max(...ys) - Math.min(...ys)) * scale <= 100_000;
  }
  let endConnected = 70;
  if (nativeLayout) {
    const minX = Math.min(...positions.map(position => position.x));
    const minY = Math.min(...positions.map(position => position.y));
    nodes.forEach(node => {
      const position = byName.get(node.name);
      node.x = 45 + (position.x - minX) * scale;
      node.y = 70 + (position.y - minY) * scale;
    });
    endConnected = Math.max(...nodes.map(node => node.y + node.h)) + 55;
  } else if (groups.length === 1 && groups[0].hubs.length === 1
    && [...groups[0].distance.values()].some(distance => distance > 1)) {
    const group = groups[0];
    const hub = group.hubs[0];
    const children = new Map(group.members.map(node => [node.name, []]));
    for (const node of group.members) {
      const distance = group.distance.get(node.name);
      if (!distance) continue;
      const parent = group.members.find(item => group.distance.get(item.name) === distance - 1
        && neighbors.get(item.name).has(node.name));
      children.get(parent.name).push(node);
    }
    const subtreeHeights = new Map();
    const subtreeHeight = node => {
      if (!subtreeHeights.has(node.name)) {
        subtreeHeights.set(node.name, Math.max(node.h,
          children.get(node.name).reduce((sum, child) => sum + subtreeHeight(child) + 25, -25)));
      }
      return subtreeHeights.get(node.name);
    };
    const sides = [[], []], heights = [0, 0];
    for (const child of children.get(hub.name)) {
      const side = heights[0] <= heights[1] ? 0 : 1;
      sides[side].push(child);
      heights[side] += subtreeHeight(child) + 25;
    }
    const maxDistance = Math.max(...group.distance.values());
    hub.x = 45 + maxDistance * 310;
    const placeBranch = (node, side, y) => {
      const height = subtreeHeight(node);
      node.x = hub.x + (side ? 1 : -1) * group.distance.get(node.name) * 310;
      node.y = y + (height - node.h) / 2;
      let childY = y;
      for (const child of children.get(node.name)) {
        placeBranch(child, side, childY);
        childY += subtreeHeight(child) + 25;
      }
    };
    sides.forEach((items, side) => {
      let y = endConnected;
      for (const node of items) {
        placeBranch(node, side, y);
        y += subtreeHeight(node) + 25;
      }
    });
    const height = Math.max(hub.h, ...heights.map(value => Math.max(0, value - 25)));
    hub.y = endConnected + (height - hub.h) / 2;
    endConnected += height + 55;
  } else if (groups.some(group => [...group.distance.values()].some(distance => distance > 1))) {
    for (const group of groups) {
      const maxDistance = Math.max(...group.distance.values());
      const levels = Array.from({ length: maxDistance + 1 }, (_, distance) =>
        group.members.filter(node => group.distance.get(node.name) === distance));
      levels[0] = group.hubs;
      for (let distance = 1; distance < levels.length; distance++) {
        const parents = levels[distance - 1];
        const averageParent = node => {
          const indexes = parents.flatMap((parent, i) => neighbors.get(node.name).has(parent.name) ? [i] : []);
          return indexes.reduce((sum, i) => sum + i, 0) / indexes.length;
        };
        levels[distance].sort((a, b) => averageParent(a) - averageParent(b));
      }
      const names = new Set(group.members.map(node => node.name));
      const groupEdges = edges.filter(edge => names.has(edge.metadata.fromTable) && names.has(edge.metadata.toTable));
      const rowSize = Math.max(...levels.map(level => level.length));
      for (let distance = maxDistance; distance >= 0; distance--) {
        const level = levels[distance];
        const sameRow = groupEdges.filter(edge => group.distance.get(edge.metadata.fromTable) === distance
          && group.distance.get(edge.metadata.toTable) === distance);
        const betweenRows = groupEdges.filter(edge =>
          Math.max(group.distance.get(edge.metadata.fromTable), group.distance.get(edge.metadata.toTable)) === distance
          && Math.abs(group.distance.get(edge.metadata.fromTable) - group.distance.get(edge.metadata.toTable)) === 1);
        const rowY = endConnected + sameRow.length * 16;
        level.forEach((node, i) => {
          node.x = 45 + (rowSize - level.length) * 155 + i * 310;
          node.y = rowY;
        });
        for (const [i, edge] of sameRow.entries()) {
          routes.set(edge, { position: 'layered', y: endConnected - 30 + i * 16, edges: sameRow });
        }
        const rowHeight = Math.max(...level.map(node => node.h));
        for (const [i, edge] of betweenRows.entries()) {
          routes.set(edge, { position: 'layered', y: rowY + rowHeight + 25 + i * 14, edges: betweenRows });
        }
        endConnected = rowY + rowHeight + 55 + betweenRows.length * 14;
      }
    }
  } else if (hubs.length > 1) {
    for (const group of groups) {
      const upper = group.members.filter(node => !group.hubs.includes(node));
      const averageHub = node => {
        const indexes = group.hubs.flatMap((hub, i) => neighbors.get(node.name).has(hub.name) ? [i] : []);
        return indexes.length ? indexes.reduce((sum, i) => sum + i, 0) / indexes.length : group.hubs.length / 2;
      };
      upper.sort((a, b) => averageHub(a) - averageHub(b));
      const names = new Set(group.members.map(node => node.name));
      const hubNames = new Set(group.hubs.map(node => node.name));
      const groupEdges = edges.filter(edge => names.has(edge.metadata.fromTable) && names.has(edge.metadata.toTable));
      const topEdges = groupEdges.filter(edge => !hubNames.has(edge.metadata.fromTable) && !hubNames.has(edge.metadata.toTable));
      const bottomEdges = groupEdges.filter(edge => hubNames.has(edge.metadata.fromTable) && hubNames.has(edge.metadata.toTable));
      const middleEdges = groupEdges.filter(edge => hubNames.has(edge.metadata.fromTable) !== hubNames.has(edge.metadata.toTable));
      const rowSize = Math.max(upper.length, group.hubs.length);
      const upperY = endConnected + topEdges.length * 16;
      const upperHeight = Math.max(0, ...upper.map(node => node.h));
      const hubY = upperY + upperHeight + 50 + middleEdges.length * 14;
      const hubHeight = Math.max(...group.hubs.map(node => node.h));
      const putRow = (items, y) => items.forEach((node, i) => {
        node.x = 45 + (rowSize - items.length) * 155 + i * 310;
        node.y = y;
      });
      putRow(upper, upperY);
      putRow(group.hubs, hubY);
      for (const [i, edge] of topEdges.entries()) routes.set(edge, { position: 'top', y: endConnected - 30 + i * 16, edges: topEdges, hubNames });
      for (const [i, edge] of middleEdges.entries()) routes.set(edge, { position: 'middle', y: upperY + upperHeight + 25 + i * 14, edges: middleEdges, hubNames });
      for (const [i, edge] of bottomEdges.entries()) routes.set(edge, { position: 'bottom', y: hubY + hubHeight + 25 + i * 16, edges: bottomEdges, hubNames });
      endConnected = hubY + hubHeight + 55 + bottomEdges.length * 16;
    }
  } else {
    const hubColumn = Math.floor(columns / 2);
    const slots = Array.from({ length: columns }, (_, i) => i).filter(i => i !== hubColumn);
    const hub = connected.reduce((best, node) => !best || degree(node) > degree(best) ? node : best, null);
    const hubNeighbors = neighbors.get(hub?.name) ?? new Set();
    const others = connected.filter(node => node !== hub).sort((a, b) =>
      Number(hubNeighbors.has(b.name)) - Number(hubNeighbors.has(a.name)) || degree(b) - degree(a));
    for (let i = 0; i < others.length; i += slots.length) {
      const row = others.slice(i, i + slots.length);
      row.forEach((node, j) => { node.x = 45 + slots[j] * 310; node.y = endConnected; });
      endConnected += Math.max(...row.map(node => node.h)) + 25;
    }
    if (hub) {
      hub.x = 45 + hubColumn * 310;
      hub.y = Math.max(70, 70 + (endConnected - 70 - hub.h) / 2);
      endConnected = Math.max(endConnected, hub.y + hub.h + 55);
    }
  }
  const corridorEdges = edges.filter(edge => {
    if (nativeLayout || routes.has(edge)) return false;
    const from = nodes.find(node => node.name === edge.metadata.fromTable);
    const to = nodes.find(node => node.name === edge.metadata.toTable);
    return from && to && Math.abs(from.x - to.x) > 310;
  });
  if (corridorEdges.length) {
    const padding = corridorEdges.length * 16;
    connected.forEach(node => { node.y += padding; });
    endConnected += padding;
  }
  const disconnectedY = endConnected + 35;
  if (!nativeLayout && disconnected.length) place(disconnected, disconnected.length, 45, disconnectedY);
  const width = Math.max(...nodes.map(n => n.x + 260)) + 110;
  const height = Math.max(350, Math.max(...nodes.map(n => n.y + n.h)) + 70);
  const prefix = `map-${index}`;
  const target = ref => `${prefix}-${ref}`;
  const selectable = (ref, label) => `tabindex="0" role="button" aria-label="${escape(label)}" aria-controls="${escape(target(ref))}" data-map-target="${escape(target(ref))}"`;
  const portY = (node, other, edge) => {
    if (node === other) return node.y + 46;
    const side = other.x >= node.x ? 'right' : 'left';
    const candidates = edges.flatMap((item, index) => {
      const m = item.metadata;
      const peerName = m.fromTable === node.name ? m.toTable : m.toTable === node.name ? m.fromTable : null;
      const peer = nodes.find(n => n.name === peerName);
      if (!peer || peer === node || (peer.x >= node.x ? 'right' : 'left') !== side) return [];
      return [{ item, peer, index }];
    }).sort((a, b) => a.peer.y - b.peer.y || a.index - b.index);
    if (candidates.length < 2) return node.y + 46;
    const position = candidates.findIndex(candidate => candidate.item === edge);
    return node.y + 40 + position * (node.h - 65) / (candidates.length - 1);
  };
  const portX = (node, edge, route) => {
    const candidates = route.edges.filter(item => item.metadata.fromTable === node.name || item.metadata.toTable === node.name)
      .sort((a, b) => {
        const peerX = item => {
          const other = item.metadata.fromTable === node.name ? item.metadata.toTable : item.metadata.fromTable;
          return nodes.find(n => n.name === other)?.x ?? node.x;
        };
        return peerX(a) - peerX(b);
      });
    return node.x + 20 + (candidates.indexOf(edge) + 1) * 220 / (candidates.length + 1);
  };
  const lines = edges.map(r => {
    const m = r.metadata;
    const a = nodes.find(n => n.name === m.toTable);
    const b = nodes.find(n => n.name === m.fromTable);
    if (!a || !b) return '';
    const route = routes.get(r);
    let x1, y1, x2, y2, d, label1x, label1y, label2x, label2y;
    if (route) {
      x1 = portX(a, r, route) - (a === b ? 25 : 0);
      x2 = portX(b, r, route) + (a === b ? 25 : 0);
      const top1 = route.position === 'layered' ? a.y >= b.y
        : route.position === 'top' || (route.position === 'middle' && route.hubNames.has(a.name));
      const top2 = route.position === 'layered' ? b.y >= a.y
        : route.position === 'top' || (route.position === 'middle' && route.hubNames.has(b.name));
      y1 = a.y + (top1 ? 0 : a.h);
      y2 = b.y + (top2 ? 0 : b.h);
      d = `M${x1} ${y1} V${route.y} H${x2} V${y2}`;
      label1x = x1 + 4; label1y = y1 + (top1 ? -5 : 14);
      label2x = x2 + 4; label2y = y2 + (top2 ? -5 : 14);
    } else {
      const left = a.x <= b.x;
      const sameColumn = a.x === b.x;
      x1 = a.x + (left ? 260 : 0); x2 = b.x + (sameColumn || !left ? 260 : 0);
      y1 = portY(a, b, r); y2 = portY(b, a, r);
      const corridorIndex = corridorEdges.indexOf(r);
      const corridor = 30 + corridorIndex * 16;
      const startLane = x1 + (left ? 25 : -25), endLane = x2 + (left ? -25 : 25);
      d = a === b
        ? `M${a.x + 260} ${y1} C${a.x + 300} ${y1 - 70} ${a.x + 300} ${y1 + 70} ${a.x + 260} ${y1 + 20}`
        : sameColumn
          ? `M${x1} ${y1} C${x1 + 25} ${y1} ${x2 + 25} ${y2} ${x2} ${y2}`
        : corridorIndex >= 0
          ? `M${x1} ${y1} C${startLane} ${y1} ${startLane} ${corridor} ${startLane} ${corridor} L${endLane} ${corridor} C${endLane} ${corridor} ${endLane} ${y2} ${x2} ${y2}`
        : `M${x1} ${y1} C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`;
      label1x = x1 + (left ? 10 : -18); label1y = y1 - 8;
      label2x = x2 + (sameColumn || !left ? 10 : -18); label2y = y2 - 8;
    }
    const direction = m.crossFilteringBehavior;
    const arrows = direction === 'oneDirection' || direction === 'bothDirections'
      ? `marker-end="url(#${prefix}-arrow)"${direction === 'bothDirections' ? ` marker-start="url(#${prefix}-arrow)"` : ''}` : '';
    const hasReview = linked(r);
    return `<g class="map-edge${hasReview ? ' map-has-review' : ''}" data-from="${escape(target(b.ref))}" data-to="${escape(target(a.ref))}" ${selectable(r.ref, `Relationship: ${r.name}${hasReview ? '; linked review items' : ''}`)}><title>${escape(r.name)}; ${activity(m.isActive)}; ${escape(direction || 'filter direction not returned')}${hasReview ? '; linked review items' : ''}</title><path d="${d}" fill="none" stroke="transparent" stroke-width="16"/><path class="map-edge-line" d="${d}" fill="none" stroke="#82b8bc" stroke-width="2"${m.isActive === false ? ' stroke-dasharray="7 5"' : ''} ${arrows}/><text x="${label1x}" y="${label1y}">${cardinality(m.toCardinality)}</text><text x="${label2x}" y="${label2y}">${cardinality(m.fromCardinality)}</text></g>`;
  }).join('');
  const cards = (!nativeLayout && disconnected.length
    ? `<text class="map-group-label" x="45" y="${disconnectedY - 16}">Tables without relationship links</text>` : '') + nodes.map(n => {
    const tableFields = fields(n);
    const columnCount = tableFields.filter(f => f.kind === 'column').length;
    const measureCount = tableFields.filter(f => f.kind === 'measure').length;
    return `<g class="map-table${origins.includes(n) ? ' map-origin' : ''}${n.hasReview ? ' map-has-issue' : ''}" transform="translate(${n.x} ${n.y})" ${selectable(n.ref, `Table: ${n.name}${n.hasReview ? '; linked review items' : ''}`)}${n.disconnectedKind ? ` aria-description="${escape(n.disconnectedKind)}"` : ''}><title>${escape(n.name)}${n.disconnectedKind ? `; ${escape(n.disconnectedKind)}` : ''}${n.hasReview ? '; linked review items' : ''}</title>
      <rect class="map-card" width="260" height="${n.h}" rx="11"/><rect class="map-card-icon" x="12" y="14" width="24" height="24" rx="6"/><path class="map-icon-grid" d="M18 19h12v12H18z M18 23h12 M18 27h12 M22 23v8 M26 23v8" fill="none"/>
      <text class="map-table-name" x="44" y="27" clip-path="url(#${prefix}-title-clip)">${escape(short(n.name))}</text>${n.disconnectedKind ? `<text class="map-table-kind" x="44" y="46">${escape(n.disconnectedKind)}</text>` : ''}<text class="map-table-count" x="44" y="${46 + n.headerOffset}">${columnCount} column${columnCount === 1 ? '' : 's'} · ${measureCount} measure${measureCount === 1 ? '' : 's'}</text>
      <rect class="map-card-ref" x="216" y="14" width="32" height="22" rx="6"/><text class="map-ref-label" x="232" y="29" text-anchor="middle">${escape(n.ref)}</text><path class="map-card-divider" d="M12 ${61 + n.headerOffset}H248" fill="none"/>
      ${n.rows.map((row, i) => `<g class="map-field" data-field-kind="${row.kind}" transform="translate(12 ${74 + n.headerOffset + i * 19})"><title>${escape(row.name)} (${row.kind === 'column' ? `relationship column; ${row.status}` : 'measure'})</title><path class="map-field-icon map-${row.kind}-icon" d="${row.kind === 'column' ? 'M1 1h9v10H1z M4 1v10 M7 1v10' : 'M1 1h9v10H1z M3 3h5 M3 6h1 M7 6h1 M3 9h1 M7 9h1'}" fill="none"/><text class="map-key-label" x="14" y="10" clip-path="url(#${prefix}-${row.kind === 'column' ? 'column' : 'row'}-clip)">${escape(short(row.name))}</text>${row.kind === 'column' ? `<text class="map-column-status" x="236" y="10" text-anchor="end" clip-path="url(#${prefix}-status-clip)">${escape(compactColumnStatus(row.status))}</text>` : ''}</g>`).join('') || `<text class="map-key-label map-key-empty" x="12" y="${84 + n.headerOffset}">No relationship columns or measures shown</text>`}${n.moreFields ? `<text class="map-key-empty" x="12" y="${n.h - 7 - (n.hasReview ? 25 : 0) - (n.allFields.length ? 25 : 0)}">More fields in table details</text>` : ''}${n.hasReview ? `<rect class="map-review-badge" x="12" y="${n.h - 25}" width="80" height="18" rx="5"/><g class="map-review-icon" transform="translate(19 ${n.h - 22})" aria-hidden="true"><path d="M6 1 11 3v3c0 3-2 5-5 6C3 11 1 9 1 6V3z"/><path d="M6 3.5v3.5 M6 9v.1"/></g><text class="map-review-label" x="36" y="${n.h - 12}">Review</text>` : ''}</g>`;
  }).join('');
  const fieldControls = nodes.filter(n => n.allFields.length).map(n => {
    const id = `${target(n.ref)}-fields`;
    const y = Math.max(0, Math.min(n.y, height - 320));
    const entries = n.allFields.map(field => `<li><span>${escape(field.name.slice(n.name.length + 1, -1))}</span><small>${field.kind === 'column' ? `Column · ${escape(columnStatus(field))}` : 'Measure'}</small></li>`).join('');
    return `<g class="map-field-toggle" transform="translate(${n.x + 146} ${n.y + n.h - 25})" tabindex="0" role="button" aria-label="Expand fields for ${escape(n.name)}" aria-expanded="false" aria-controls="${escape(id)}" data-map-expand="${escape(id)}"><rect width="102" height="18" rx="5"/><text x="51" y="13" text-anchor="middle">Expand fields +</text></g>
      <g class="map-field-overlay" id="${escape(id)}" transform="translate(${n.x} ${y})" data-overlay-x="${n.x}" data-overlay-y="${y}" aria-label="Fields for ${escape(n.name)}"><rect class="map-card" width="260" height="320" rx="11"/><text class="map-table-name" x="12" y="25">${escape(short(n.name))}</text><text class="map-table-count" x="12" y="45">Captured columns and measures</text>
      <foreignObject x="10" y="54" width="240" height="230"><div xmlns="http://www.w3.org/1999/xhtml" class="map-fields-scroll" tabindex="0" role="region" aria-label="Captured fields for ${escape(n.name)}"><ul>${entries}</ul></div></foreignObject>
      <g class="map-field-close" tabindex="0" role="button" aria-label="Collapse fields for ${escape(n.name)}" data-map-collapse="${escape(id)}"><rect x="12" y="291" width="236" height="20" rx="5"/><text x="130" y="305" text-anchor="middle">Collapse fields −</text></g></g>`;
  }).join('');
  const missing = edges.filter(r => !nodes.some(n => n.name === r.metadata.fromTable) || !nodes.some(n => n.name === r.metadata.toTable));
  const layoutNote = nativeLayout
    ? `Table positions use the saved model diagram${saved.name ? ` “${escape(saved.name)}”` : ''}, scaled to fit the cards.`
    : `${escape(saved?.status === 'captured' ? 'The saved diagram positions could not be displayed safely.' : saved?.detail || 'No saved diagram layout was available.')} Table positions were arranged automatically.`;
  const overview = `<h4>Model shape</h4><p>${nodes.length} tables · ${edges.length} relationships</p><p>${layoutNote}</p><p>Cards show relationship columns and up to three measures. Use Expand fields on a card to scroll through all captured columns and measures. Column labels include the captured data type and visibility; ? means not returned. Hidden means the column or its table is hidden; it does not restrict access. Select a table for field details, or a line for relationship details. Use Tab and Enter to select with the keyboard.</p><h4>Worth a look</h4><p>${edges.filter(r => r.metadata.isActive === false).length} inactive relationships · ${edges.filter(r => r.metadata.crossFilteringBehavior === 'bothDirections').length} two-way filter paths.</p><p>${disconnected.length} tables have no relationship links${disconnected.length ? `: ${disconnected.map(n => escape(n.name)).join(', ')}` : ''}. Disconnected tables and inactive relationships can be intentional. Calculation groups commonly have no relationships and are excluded from the disconnected-table check. A review badge on a calculation group can refer to another check or recommendation. A possible measures table has measures and no visible columns; confirm its purpose with the owner.</p>${missing.length ? `<p class="map-warning">${missing.length} relationships cannot be drawn because an endpoint table is missing from the captured information. See relationship details below.</p>` : ''}<p>The layout does not confirm fact or dimension roles. Purple tables are identified from relationship endpoints. These are structural observations, not additional review findings.</p>`;
  const detailPanels = nodes.map(n => `<section id="${escape(target(n.ref))}" class="map-selection" hidden><h4>${escape(n.name)}</h4><small>${escape(n.ref)}${n.disconnectedKind ? ` · ${escape(n.disconnectedKind)}` : ''}</small><p>${escape(n.metadata.description || 'No table description supplied.')}</p>${reviewDetails(n)}<h4>Columns and measures</h4>${fields(n).map(f => `<article><strong>${escape(f.name)}</strong><small>${escape(f.ref)} · ${escape(f.kind)}${f.kind === 'column' ? ` · ${escape(columnStatus(f))}` : ''}</small><p>${escape(f.metadata.description || 'No description supplied.')}</p>${f.metadata.expression ? `<code>${escape(f.metadata.expression)}</code>` : ''}</article>`).join('')}</section>`).join('') +
    edges.map(r => `<section id="${escape(target(r.ref))}" class="map-selection" hidden><h4>${escape(r.name)}</h4><small>${escape(r.ref)}</small><p>${escape(r.metadata.fromTable)}[${escape(r.metadata.fromColumn)}] (${escape(r.metadata.fromCardinality || 'not returned')})</p><p>${escape(r.metadata.toTable)}[${escape(r.metadata.toColumn)}] (${escape(r.metadata.toCardinality || 'not returned')})</p><p>${activity(r.metadata.isActive)} · ${escape(r.metadata.crossFilteringBehavior || 'Filter direction not returned')}</p>${reviewDetails(r)}<p>For one-direction relationships, filters travel from the To table toward the From table. For two-way relationships, arrows point both ways. Other or unavailable directions have no arrows.</p></section>`).join('');
  return `<div class="model-map">
    <div class="map-shell"><div class="map-stage"><div class="map-tools" role="group" aria-label="Diagram controls"><button type="button" data-map-action="out" aria-label="Zoom out">−</button><button type="button" data-map-action="in" aria-label="Zoom in">+</button><button type="button" data-map-action="fit">Fit</button><button type="button" data-map-action="highlight" aria-pressed="false">Highlight review issues</button></div><svg class="map-svg" viewBox="0 0 ${width} ${height}" data-map-view="0 0 ${width} ${height}" role="group" aria-label="Model relationship diagram"><defs><marker id="${prefix}-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#82b8bc"/></marker><clipPath id="${prefix}-title-clip"><rect x="44" y="8" width="164" height="25"/></clipPath><clipPath id="${prefix}-row-clip"><rect x="14" y="0" width="222" height="14"/></clipPath><clipPath id="${prefix}-column-clip"><rect x="14" y="0" width="108" height="14"/></clipPath><clipPath id="${prefix}-status-clip"><rect x="126" y="0" width="110" height="14"/></clipPath></defs>${lines}${cards}${fieldControls}</svg><div class="map-legend"><span><svg viewBox="0 0 12 12" aria-hidden="true"><path class="map-field-icon map-column-icon" d="M1 1h9v10H1z M4 1v10 M7 1v10" fill="none"/></svg> Relationship column</span><span><svg viewBox="0 0 12 12" aria-hidden="true"><path class="map-field-icon map-measure-icon" d="M1 1h9v10H1z M3 3h5 M3 6h1 M7 6h1 M3 9h1 M7 9h1" fill="none"/></svg> Measure</span><span>Solid: active · Dashed: inactive · Arrows: filter direction · 1 / *: cardinality · ?: not returned</span></div></div><aside class="map-sidebar" aria-label="Selected model details"><div class="map-overview">${overview}</div><div class="map-selection-container" aria-live="polite">${detailPanels}</div><button type="button" data-map-action="back" hidden>Back to model shape</button></aside></div>
    <p class="section-note">Review badges and amber relationship lines indicate directly linked checks or cited recommendations, not new findings. An unmarked item is not a pass. Drag the background to pan; use the zoom buttons or Ctrl + scroll to zoom. This shows configured relationships, not verified key uniqueness, data quality, security or tested answers.</p>
    <details class="coverage map-relationships"><summary>Relationship details <span class="muted">${edges.length} relationships</span></summary><div class="scroll"><table><thead><tr><th>Relationship</th><th>From endpoint</th><th>To endpoint</th><th>Configured behavior</th><th>Evidence</th></tr></thead><tbody>${edges.map(r => `<tr><td>${escape(r.name)}</td><td>${escape(r.metadata.fromTable)}[${escape(r.metadata.fromColumn)}] (${cardinality(r.metadata.fromCardinality)})</td><td>${escape(r.metadata.toTable)}[${escape(r.metadata.toColumn)}] (${cardinality(r.metadata.toCardinality)})</td><td>${activity(r.metadata.isActive)} · ${escape(r.metadata.crossFilteringBehavior || 'Not returned')}</td><td>${escape(r.ref)}</td></tr>`).join('')}</tbody></table></div></details>
  </div>`;
}

export const modelMapStyles = `
.map-shell{display:grid;grid-template-columns:minmax(0,1fr) 285px;border:1px solid #43515a;border-radius:10px;overflow:hidden;background:#191f26;color:#e5ecef;margin-top:16px}
.map-stage{position:relative;min-width:0;height:660px;background:radial-gradient(ellipse at 40% 40%,#232c34,#191f26)}
.map-tools{position:absolute;top:12px;left:12px;right:12px;display:flex;flex-wrap:wrap;gap:6px;z-index:1}
.model-map button{border:1px solid #52636f;border-radius:6px;background:#242d35;color:#e5ecef;padding:7px 10px;font:inherit;font-size:12px;cursor:pointer}
.model-map button:hover,.model-map button[aria-pressed=true]{background:#40505c}
.map-svg{width:100%;height:100%;display:block;touch-action:none;cursor:grab}
.map-svg text{fill:#c5d3d9;font:12px "Segoe UI",sans-serif;user-select:none;pointer-events:none}
.map-svg .map-table-name{font-size:16px;font-weight:700;fill:#e5ecef}
.map-svg .map-table-kind{font-size:12px;fill:#a7e8d2}
.map-svg .map-table-count{font-size:12px;fill:#a5b4bc}
.map-svg .map-group-label{font-size:14px;font-weight:600;fill:#a7e8d2}
.map-table .map-card{fill:#182d30;stroke:#5f9e8e;stroke-width:1.5}
.map-origin .map-card{fill:#252b47;stroke:#8991e4}
.map-card-icon{fill:#28524a;stroke:none}.map-origin .map-card-icon{fill:#414770}
.map-icon-grid{stroke:#9fe9cf;stroke-width:1.1}.map-origin .map-icon-grid{stroke:#d0d5ff}
.map-card-ref{fill:#ffffff12;stroke:#ffffff26;stroke-width:1}
.map-svg .map-ref-label{font-size:10px;font-weight:650;fill:#b8d5cc}
.map-card-divider{stroke:#ffffff24;stroke-width:1}.map-field-icon{stroke-width:1;stroke-linecap:round;stroke-linejoin:round}.map-column-icon{stroke:#8ad6be}.map-measure-icon{stroke:#c6c6ff}
.map-svg .map-key-label{fill:#d0e3de}
.map-svg .map-column-status{fill:#a5b4bc;font-size:10px}
.map-svg .map-key-empty{fill:#93aaa9;font-size:11px}
.map-field-toggle,.map-field-close{cursor:pointer}
.map-field-toggle rect,.map-field-close rect{fill:#28524a;stroke:#8ad6be}
.map-svg .map-field-toggle text,.map-svg .map-field-close text{fill:#e5ecef;font-size:11px;font-weight:600}
.map-field-overlay{display:none}.map-field-overlay.is-open{display:inline}
.map-field-overlay .map-card{fill:#182d30;stroke:#8ee9c9;stroke-width:2}
.map-fields-scroll{box-sizing:border-box;width:100%;height:100%;overflow:auto;touch-action:pan-y;color:#e5ecef;background:#202e32;font:12px "Segoe UI",sans-serif}
.map-fields-scroll ul{list-style:none;margin:0;padding:0}.map-fields-scroll li{padding:7px 8px;border-bottom:1px solid #405057;overflow-wrap:anywhere}
.map-fields-scroll span,.map-fields-scroll small{display:block}.map-fields-scroll small{color:#a7c3bb;margin-top:3px}
.map-field-toggle:focus-visible,.map-field-close:focus-visible,.map-fields-scroll:focus-visible{outline:2px solid #8ee9c9;outline-offset:2px}
.map-review-badge{fill:#573e19;stroke:#edb75c;stroke-width:1}
.map-review-icon{fill:none;stroke:#ffe0a6;stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round}
.map-svg .map-review-label{fill:#ffe0a6;font-size:12px;font-weight:700}
.map-edge.map-has-review .map-edge-line{stroke:#edb75c;stroke-width:3}
.map-table,.map-edge{cursor:pointer}
.map-table:hover .map-card,.map-table:focus .map-card{stroke:#8ee9c9;stroke-width:3}
.map-highlight .map-has-issue .map-card{stroke:#edb75c;stroke-width:3}
.map-edge:hover .map-edge-line,.map-edge:focus .map-edge-line,.map-edge[aria-pressed=true] .map-edge-line{stroke:#8ee9c9;stroke-width:3}
.map-svg [aria-pressed=true] .map-card{stroke:#8ee9c9;stroke-width:3}
.map-focused .map-table:not(.map-related),.map-focused .map-edge:not(.map-related){opacity:.22}
.map-focused .map-edge.map-related .map-edge-line{stroke-width:3}
.map-tools button:focus-visible,.map-sidebar button:focus-visible,.map-svg g:focus-visible{outline:2px solid #8ee9c9;outline-offset:3px}
.map-legend{position:absolute;bottom:0;left:0;right:0;background:#191f26ed;padding:10px 12px;font-size:11px;color:#b8c5cc;pointer-events:none}
.map-sidebar{border-left:1px solid #43515a;background:#1b2229;padding:18px;max-height:660px;overflow:auto;overflow-wrap:anywhere}
.map-sidebar h4{font-size:15px;margin:12px 0 8px;color:#e5ecef}
.map-sidebar p,.map-sidebar small{font-size:12px;color:#b8c5cc}
.map-sidebar article{border-left:3px solid #838cf2;padding:8px 10px;background:#242d35;margin:10px 0;font-size:12px}
.map-sidebar code{display:block;color:#e5ecef;background:#303c45;white-space:pre-wrap}
.map-sidebar a{color:#8ee9c9}
.map-warning{border-left:3px solid #edb75c;padding-left:8px}
.map-launch,.map-expand{display:inline-block;margin:0 6px 2px 0;padding:9px 14px;border:1px solid var(--teal);border-radius:7px;background:var(--teal);color:white;font:inherit;font-size:13px;font-weight:650;text-decoration:none;cursor:pointer}
.map-launch:hover,.map-expand:hover{background:#095953}
.map-expanded-open{overflow:hidden}
.model-structure.map-expanded{position:fixed;inset:0;z-index:1000;overflow:auto;margin:0;border:0;border-radius:0;padding:18px 22px;background:#fff}
.map-expanded .map-stage{height:calc(100vh - 180px);min-height:360px}
.map-expanded .map-sidebar{max-height:calc(100vh - 180px)}
.map-window{display:none}
.map-only>.layout,.map-only>.topbar,.map-only>.skip-link{display:none!important}
.map-only{background:#191f26}
.map-only .map-window{display:block;padding:18px 22px;color:#e5ecef}
.map-window-header{display:flex;justify-content:space-between;align-items:center;gap:18px;margin-bottom:16px}
.map-window-header h1{font-size:23px;letter-spacing:-.4px;color:#e5ecef;margin:0 0 5px}
.map-window-header p{margin:0;color:#b8c5cc;font-size:13px}
.map-window-header a{color:#8ee9c9;white-space:nowrap}
.map-only .model-structure{padding:0;margin:0;background:transparent;border:0;box-shadow:none}
.map-only .model-structure>.subsection-head,.map-only .model-structure>.section-note,.map-only .map-launch,.map-only .map-expand{display:none}
.map-only .map-shell{margin:0;grid-template-columns:minmax(0,1fr) 340px}
.map-only .map-stage{height:calc(100vh - 130px);min-height:500px}
.map-only .map-sidebar{max-height:calc(100vh - 130px)}
.map-only .model-map>.section-note,.map-only .coverage{color:#b8c5cc}
.map-only .coverage .muted{color:#b8c5cc}
.map-only .supporting-details pre{color:#e5ecef}
.map-shell{border-color:#31535a;border-radius:14px;box-shadow:0 12px 30px #102e3020}
.map-stage{background-color:#101d25;background-image:radial-gradient(circle,#8ee9c925 1px,transparent 1.2px),radial-gradient(ellipse at 42% 45%,#18383b,#101d25 75%);background-size:24px 24px,100% 100%}
.map-tools{gap:7px}.model-map button{background:#1b3036;border-color:#44656a;border-radius:7px;box-shadow:0 3px 8px #00000025}
.model-map button:hover,.model-map button[aria-pressed=true]{background:#28514d;border-color:#8ee9c9}
.map-sidebar{background:linear-gradient(180deg,#172c31,#132126);border-color:#31535a}
.map-sidebar h4{color:#a7e8d2;letter-spacing:.01em}.map-sidebar article{border-color:#71c8ab;background:#20383c;border-radius:0 7px 7px 0}
.map-legend{display:flex;align-items:center;gap:6px 16px;flex-wrap:wrap;background:#102329eb;border-top:1px solid #41655f;color:#c0dbd2}
.map-legend span{display:inline-flex;align-items:center;gap:5px}.map-legend svg{width:12px;height:12px;flex-shrink:0}
.map-legend::after{content:"Review badge / amber line: linked review";color:#ffe0a6}
@media(max-width:900px){.map-only .map-shell{grid-template-columns:1fr}.map-only .map-stage{height:65vh;min-height:400px}.map-only .map-sidebar{max-height:340px}.map-window-header{align-items:flex-start;flex-direction:column}}
@media(max-width:900px){.map-shell{grid-template-columns:1fr}.map-sidebar{border-left:0;border-top:1px solid #43515a;max-height:340px}.map-stage{height:600px}}
@media print{.map-launch,.map-expand{display:none}.map-expanded-open{overflow:visible}.model-structure.map-expanded{position:static;overflow:visible;padding:0}.map-expanded .map-stage{height:auto;min-height:0}.map-only .map-window{color:#143b36;padding:0}.map-only .map-window-header h1{color:#143b36}.map-only .map-stage{height:auto;min-height:0}}
@media print{.map-tools,.map-sidebar,.map-legend{display:none!important}.map-shell{display:block;background:white;border-color:#aaa;box-shadow:none}.map-stage{height:auto;background:white}.map-svg{height:auto;max-height:650px}.map-svg text,.map-svg .map-key-label,.map-svg .map-ref-label{fill:#143b36}.map-table .map-card,.map-card-icon,.map-origin .map-card-icon,.map-card-ref{fill:white;stroke:#52636f}.map-icon-grid,.map-origin .map-icon-grid,.map-card-divider,.map-field-icon{stroke:#52636f}.map-edge-line{stroke:#52636f}.map-review-badge{fill:white;stroke:#7a4c00}.map-svg .map-review-label{fill:#7a4c00}.map-svg .map-table-name{fill:#143b36}.map-svg .map-table-count,.map-svg .map-table-kind,.map-svg .map-key-empty,.map-svg .map-column-status{fill:#52636f}}
@media print{.map-review-icon{stroke:#7a4c00}}
@media print{.map-focused .map-table:not(.map-related),.map-focused .map-edge:not(.map-related){opacity:1}}
`;

export function initializeModelMaps() {
  const requested = new URL(location.href).searchParams.get('map');
  document.querySelectorAll('.map-launch').forEach(link => {
    const url = new URL(location.href);
    url.searchParams.set('map', link.closest('.model-structure').dataset.mapModel);
    url.hash = '';
    link.href = url.href;
  });
  document.querySelectorAll('.map-expand').forEach(button => {
    const section = button.closest('.model-structure');
    const setExpanded = expanded => {
      section.classList.toggle('map-expanded', expanded);
      document.body.classList.toggle('map-expanded-open', expanded);
      button.setAttribute('aria-pressed', String(expanded));
      button.textContent = expanded ? 'Close expanded map' : 'Expand model map';
    };
    button.addEventListener('click', () => setExpanded(!section.classList.contains('map-expanded')));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && section.classList.contains('map-expanded')) {
        setExpanded(false);
        button.focus();
      }
    });
    section.querySelectorAll('.finding-link').forEach(link => link.addEventListener('click', () => {
      if (section.classList.contains('map-expanded')) setExpanded(false);
    }));
  });
  const selectedSection = [...document.querySelectorAll('.model-section')].find(section => section.dataset.model === requested);
  if (selectedSection) {
    document.body.classList.add('map-only');
    const container = document.createElement('main');
    container.className = 'map-window';
    const header = document.createElement('header');
    header.className = 'map-window-header';
    const copy = document.createElement('div');
    const title = document.createElement('h1');
    title.textContent = selectedSection.querySelector('h2').textContent;
    document.title = title.textContent + ' - Model map';
    const description = document.createElement('p');
    description.textContent = 'Model relationship map - configured metadata, not tested answers';
    copy.append(title, description);
    const back = document.createElement('a');
    const assessmentUrl = new URL(location.href);
    assessmentUrl.searchParams.delete('map');
    assessmentUrl.hash = selectedSection.id;
    back.href = assessmentUrl.href;
    back.textContent = 'View assessment';
    header.append(copy, back);
    const structure = [...document.querySelectorAll('.model-structure')].find(map => map.dataset.mapModel === requested);
    structure.hidden = false;
    structure.querySelectorAll('.finding-link').forEach(link => {
      const url = new URL(assessmentUrl);
      url.hash = link.hash;
      link.href = url.href;
    });
    container.append(header, structure);
    document.body.append(container);
  }
  document.querySelectorAll('.model-map').forEach(root => {
    const svg = root.querySelector('.map-svg');
    const initial = svg.dataset.mapView.split(' ').map(Number);
    let view = [...initial], drag = null, printView = null;
    const apply = () => svg.setAttribute('viewBox', view.join(' '));
    const zoom = factor => {
      const width = Math.min(initial[2] * 3, Math.max(initial[2] / 8, view[2] * factor));
      const height = view[3] * width / view[2];
      view = [view[0] + (view[2] - width) / 2, view[1] + (view[3] - height) / 2, width, height];
      apply();
    };
    const select = target => {
      root.querySelectorAll('.map-selection').forEach(panel => panel.hidden = panel.id !== target);
      root.querySelector('.map-overview').hidden = Boolean(target);
      root.querySelector('[data-map-action="back"]').hidden = !target;
      svg.querySelectorAll('[data-map-target]').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.mapTarget === target)));
      const selected = [...svg.querySelectorAll('[data-map-target]')].find(item => item.dataset.mapTarget === target);
      const relatedEdges = [...svg.querySelectorAll('.map-edge')].filter(edge =>
        selected?.classList.contains('map-table')
          ? edge.dataset.from === target || edge.dataset.to === target
          : edge === selected);
      const relatedTables = new Set(relatedEdges.flatMap(edge => [edge.dataset.from, edge.dataset.to]));
      if (selected?.classList.contains('map-table')) relatedTables.add(target);
      svg.querySelectorAll('.map-table').forEach(item => item.classList.toggle('map-related', relatedTables.has(item.dataset.mapTarget)));
      svg.querySelectorAll('.map-edge').forEach(item => item.classList.toggle('map-related', relatedEdges.includes(item)));
      root.classList.toggle('map-focused', Boolean(selected));
      root.querySelector('.map-sidebar').scrollTop = 0;
    };
    root.querySelectorAll('[data-map-action]').forEach(button => button.addEventListener('click', () => {
      const action = button.dataset.mapAction;
      if (action === 'in') zoom(.8);
      if (action === 'out') zoom(1.25);
      if (action === 'fit') { view = [...initial]; apply(); }
      if (action === 'back') select(null);
      if (action === 'highlight') button.setAttribute('aria-pressed', String(root.classList.toggle('map-highlight')));
    }));
    svg.querySelectorAll('[data-map-target]').forEach(item => {
      const activate = () => select(item.getAttribute('aria-pressed') === 'true' ? null : item.dataset.mapTarget);
      item.addEventListener('click', activate);
      item.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); }
      });
    });
    let expandedControl = null, fieldView = null;
    const closeFields = restoreFocus => {
      if (!expandedControl) return;
      const overlay = document.getElementById(expandedControl.dataset.mapExpand);
      overlay.classList.remove('is-open');
      expandedControl.setAttribute('aria-expanded', 'false');
      if (fieldView) { view = fieldView; fieldView = null; apply(); }
      if (restoreFocus) expandedControl.focus({ preventScroll: true });
      expandedControl = null;
    };
    const activateFieldControl = (item, action) => {
      item.addEventListener('click', event => { event.stopPropagation(); action(); });
      item.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          action();
        }
      });
    };
    svg.querySelectorAll('[data-map-expand]').forEach(control => {
      activateFieldControl(control, () => {
        if (expandedControl === control) { closeFields(true); return; }
        closeFields(false);
        const overlay = document.getElementById(control.dataset.mapExpand);
        expandedControl = control;
        fieldView = [...view];
        const width = Math.min(view[2], 600), height = Math.min(view[3], 600);
        view = [Number(overlay.dataset.overlayX) + 130 - width / 2,
          Number(overlay.dataset.overlayY) + 160 - height / 2, width, height];
        apply();
        control.setAttribute('aria-expanded', 'true');
        svg.append(overlay);
        overlay.classList.add('is-open');
        overlay.querySelector('.map-fields-scroll').focus({ preventScroll: true });
      });
    });
    svg.querySelectorAll('[data-map-collapse]').forEach(control =>
      activateFieldControl(control, () => closeFields(true)));
    svg.querySelectorAll('.map-field-overlay').forEach(overlay => {
      overlay.addEventListener('wheel', event => event.stopPropagation());
      overlay.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeFields(true);
        }
      });
    });
    svg.addEventListener('wheel', event => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoom(event.deltaY > 0 ? 1.12 : .89);
    }, { passive: false });
    svg.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('[data-map-target], [data-map-expand], .map-field-overlay')) return;
      drag = { x: event.clientX, y: event.clientY, view: [...view] };
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (!drag) return;
      const rect = svg.getBoundingClientRect();
      const scale = Math.max(view[2] / rect.width, view[3] / rect.height);
      view = [drag.view[0] - (event.clientX - drag.x) * scale, drag.view[1] - (event.clientY - drag.y) * scale, view[2], view[3]];
      apply();
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) svg.addEventListener(event, () => { drag = null; });
    window.addEventListener('beforeprint', () => {
      if (printView) return;
      printView = [...view]; view = [...initial]; apply();
    });
    window.addEventListener('afterprint', () => {
      if (!printView) return;
      view = printView; printView = null; apply();
    });
  });
}
