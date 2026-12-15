const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const short = value => value.length > 30 ? `${value.slice(0, 29)}...` : value;
const cardinality = value => value === 'one' ? '1' : value === 'many' ? '*' : '?';
const activity = value => value === true ? 'Active' : value === false ? 'Inactive' : 'Activity not returned';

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
    n.keys = [...new Set(edges.flatMap(r => [
      r.metadata.fromTable === n.name ? r.metadata.fromColumn : null,
      r.metadata.toTable === n.name ? r.metadata.toColumn : null,
    ]).filter(Boolean))];
    n.measures = fields(n).filter(field => field.kind === 'measure');
    n.rows = [
      ...n.keys.slice(0, 6).map(name => ({ kind: 'column', name })),
      ...n.measures.slice(0, 3).map(field => ({ kind: 'measure', name: field.name.slice(n.name.length + 1, -1) })),
    ];
    n.moreFields = n.keys.length > 6 || n.measures.length > 3;
    n.h = 88 + Math.max(1, n.rows.length) * 19 + (n.moreFields ? 16 : 0) + (n.hasReview ? 25 : 0);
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
  const endRelated = place(related, 1, 45, 70);
  const endOrigins = place(origins, 2, 490, 70);
  const disconnectedY = Math.max(endRelated, endOrigins) + 35;
  place(disconnected, 3, 45, disconnectedY);
  const width = Math.max(...nodes.map(n => n.x + 260)) + 110;
  const height = Math.max(...nodes.map(n => n.y + n.h)) + 70;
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
  const lines = edges.map(r => {
    const m = r.metadata;
    const a = nodes.find(n => n.name === m.toTable);
    const b = nodes.find(n => n.name === m.fromTable);
    if (!a || !b) return '';
    const left = a.x <= b.x;
    const x1 = a.x + (left ? 260 : 0), x2 = b.x + (left ? 0 : 260);
    const y1 = portY(a, b, r), y2 = portY(b, a, r);
    const d = a === b
      ? `M${a.x + 260} ${y1} C${a.x + 340} ${y1 - 70} ${a.x + 340} ${y1 + 70} ${a.x + 260} ${y1 + 20}`
      : `M${x1} ${y1} C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`;
    const direction = m.crossFilteringBehavior;
    const arrows = direction === 'oneDirection' || direction === 'bothDirections'
      ? `marker-end="url(#${prefix}-arrow)"${direction === 'bothDirections' ? ` marker-start="url(#${prefix}-arrow)"` : ''}` : '';
    const hasReview = linked(r);
    return `<g class="map-edge${hasReview ? ' map-has-review' : ''}" data-from="${escape(target(b.ref))}" data-to="${escape(target(a.ref))}" ${selectable(r.ref, `Relationship: ${r.name}${hasReview ? '; linked review items' : ''}`)}><title>${escape(r.name)}; ${activity(m.isActive)}; ${escape(direction || 'filter direction not returned')}${hasReview ? '; linked review items' : ''}</title><path d="${d}" fill="none" stroke="transparent" stroke-width="16"/><path class="map-edge-line" d="${d}" fill="none" stroke="#82b8bc" stroke-width="2"${m.isActive === false ? ' stroke-dasharray="7 5"' : ''} ${arrows}/><text x="${x1 + (left ? 10 : -18)}" y="${y1 - 8}">${cardinality(m.toCardinality)}</text><text x="${x2 + (left ? -18 : 10)}" y="${y2 - 8}">${cardinality(m.fromCardinality)}</text></g>`;
  }).join('');
  const cards = (disconnected.length
    ? `<text class="map-group-label" x="45" y="${disconnectedY - 16}">Tables without relationship links</text>` : '') + nodes.map(n => {
    const tableFields = fields(n);
    const columnCount = tableFields.filter(f => f.kind === 'column').length;
    const measureCount = tableFields.filter(f => f.kind === 'measure').length;
    return `<g class="map-table${origins.includes(n) ? ' map-origin' : ''}${n.hasReview ? ' map-has-issue' : ''}" transform="translate(${n.x} ${n.y})" ${selectable(n.ref, `Table: ${n.name}${n.hasReview ? '; linked review items' : ''}`)}><title>${escape(n.name)}${n.hasReview ? '; linked review items' : ''}</title>
      <rect class="map-card" width="260" height="${n.h}" rx="11"/><rect class="map-card-icon" x="12" y="14" width="24" height="24" rx="6"/><path class="map-icon-grid" d="M18 19h12v12H18z M18 23h12 M18 27h12 M22 23v8 M26 23v8" fill="none"/>
      <text class="map-table-name" x="44" y="27" clip-path="url(#${prefix}-title-clip)">${escape(short(n.name))}</text><text class="map-table-count" x="44" y="46">${columnCount} column${columnCount === 1 ? '' : 's'} · ${measureCount} measure${measureCount === 1 ? '' : 's'}</text>
      <rect class="map-card-ref" x="216" y="14" width="32" height="22" rx="6"/><text class="map-ref-label" x="232" y="29" text-anchor="middle">${escape(n.ref)}</text><path class="map-card-divider" d="M12 61H248" fill="none"/>
      ${n.rows.map((row, i) => `<g class="map-field" data-field-kind="${row.kind}" transform="translate(12 ${74 + i * 19})"><title>${escape(row.name)} (${row.kind === 'column' ? 'relationship column' : 'measure'})</title><path class="map-field-icon map-${row.kind}-icon" d="${row.kind === 'column' ? 'M1 1h9v10H1z M4 1v10 M7 1v10' : 'M1 1h9v10H1z M3 3h5 M3 6h1 M7 6h1 M3 9h1 M7 9h1'}" fill="none"/><text class="map-key-label" x="14" y="10" clip-path="url(#${prefix}-row-clip)">${escape(short(row.name))}</text></g>`).join('') || '<text class="map-key-label map-key-empty" x="12" y="84">No relationship columns or measures shown</text>'}${n.moreFields ? `<text class="map-key-empty" x="12" y="${n.h - 7 - (n.hasReview ? 25 : 0)}">More fields in table details</text>` : ''}${n.hasReview ? `<rect class="map-review-badge" x="12" y="${n.h - 25}" width="80" height="18" rx="5"/><g class="map-review-icon" transform="translate(19 ${n.h - 22})" aria-hidden="true"><path d="M6 1 11 3v3c0 3-2 5-5 6C3 11 1 9 1 6V3z"/><path d="M6 3.5v3.5 M6 9v.1"/></g><text class="map-review-label" x="36" y="${n.h - 12}">Review</text>` : ''}</g>`;
  }).join('');
  const missing = edges.filter(r => !nodes.some(n => n.name === r.metadata.fromTable) || !nodes.some(n => n.name === r.metadata.toTable));
  const overview = `<h4>Model shape</h4><p>${nodes.length} tables · ${edges.length} relationships</p><p>Cards show relationship columns and up to three measures. Select a table for all captured fields, or a line for relationship details. Use Tab and Enter to select with the keyboard.</p><h4>Worth a look</h4><p>${edges.filter(r => r.metadata.isActive === false).length} inactive relationships · ${edges.filter(r => r.metadata.crossFilteringBehavior === 'bothDirections').length} two-way filter paths.</p><p>${disconnected.length} tables have no relationship links${disconnected.length ? `: ${disconnected.map(n => escape(n.name)).join(', ')}` : ''}. Disconnected tables and inactive relationships can be intentional.</p>${missing.length ? `<p class="map-warning">${missing.length} relationships cannot be drawn because an endpoint table is missing from the captured information. See relationship details below.</p>` : ''}<p>These are structural observations, not additional review findings. Purple tables are identified from relationship endpoints, not confirmed fact-table roles.</p>`;
  const detailPanels = nodes.map(n => `<section id="${escape(target(n.ref))}" class="map-selection" hidden><h4>${escape(n.name)}</h4><small>${escape(n.ref)}</small><p>${escape(n.metadata.description || 'No table description supplied.')}</p>${reviewDetails(n)}<h4>Columns and measures</h4>${fields(n).map(f => `<article><strong>${escape(f.name)}</strong><small>${escape(f.ref)} · ${escape(f.kind)}</small><p>${escape(f.metadata.description || 'No description supplied.')}</p>${f.metadata.expression ? `<code>${escape(f.metadata.expression)}</code>` : ''}</article>`).join('')}</section>`).join('') +
    edges.map(r => `<section id="${escape(target(r.ref))}" class="map-selection" hidden><h4>${escape(r.name)}</h4><small>${escape(r.ref)}</small><p>${escape(r.metadata.fromTable)}[${escape(r.metadata.fromColumn)}] (${escape(r.metadata.fromCardinality || 'not returned')})</p><p>${escape(r.metadata.toTable)}[${escape(r.metadata.toColumn)}] (${escape(r.metadata.toCardinality || 'not returned')})</p><p>${activity(r.metadata.isActive)} · ${escape(r.metadata.crossFilteringBehavior || 'Filter direction not returned')}</p>${reviewDetails(r)}<p>For one-direction relationships, filters travel from the To table toward the From table. For two-way relationships, arrows point both ways. Other or unavailable directions have no arrows.</p></section>`).join('');
  return `<div class="model-map">
    <div class="map-shell"><div class="map-stage"><div class="map-tools" role="group" aria-label="Diagram controls"><button type="button" data-map-action="out" aria-label="Zoom out">−</button><button type="button" data-map-action="in" aria-label="Zoom in">+</button><button type="button" data-map-action="fit">Fit</button><button type="button" data-map-action="highlight" aria-pressed="false">Highlight review issues</button></div><svg class="map-svg" viewBox="0 0 ${width} ${height}" data-map-view="0 0 ${width} ${height}" role="group" aria-label="Model relationship diagram"><defs><marker id="${prefix}-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#82b8bc"/></marker><clipPath id="${prefix}-title-clip"><rect x="44" y="8" width="164" height="25"/></clipPath><clipPath id="${prefix}-row-clip"><rect x="14" y="0" width="222" height="14"/></clipPath></defs>${lines}${cards}</svg><div class="map-legend"><span><svg viewBox="0 0 12 12" aria-hidden="true"><path class="map-field-icon map-column-icon" d="M1 1h9v10H1z M4 1v10 M7 1v10" fill="none"/></svg> Relationship column</span><span><svg viewBox="0 0 12 12" aria-hidden="true"><path class="map-field-icon map-measure-icon" d="M1 1h9v10H1z M3 3h5 M3 6h1 M7 6h1 M3 9h1 M7 9h1" fill="none"/></svg> Measure</span><span>Solid: active · Dashed: inactive · Arrows: filter direction · 1 / *: cardinality · ?: not returned</span></div></div><aside class="map-sidebar" aria-label="Selected model details"><div class="map-overview">${overview}</div><div class="map-selection-container" aria-live="polite">${detailPanels}</div><button type="button" data-map-action="back" hidden>Back to model shape</button></aside></div>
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
.map-svg .map-key-empty{fill:#93aaa9;font-size:11px}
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
.map-launch{display:inline-block;margin:0 0 2px;padding:9px 14px;border:1px solid var(--teal);border-radius:7px;background:var(--teal);color:white;font-size:13px;font-weight:650;text-decoration:none}
.map-launch:hover{background:#095953}
.map-window{display:none}
.map-only>.layout,.map-only>.topbar,.map-only>.skip-link{display:none!important}
.map-only{background:#191f26}
.map-only .map-window{display:block;padding:18px 22px;color:#e5ecef}
.map-window-header{display:flex;justify-content:space-between;align-items:center;gap:18px;margin-bottom:16px}
.map-window-header h1{font-size:23px;letter-spacing:-.4px;color:#e5ecef;margin:0 0 5px}
.map-window-header p{margin:0;color:#b8c5cc;font-size:13px}
.map-window-header a{color:#8ee9c9;white-space:nowrap}
.map-only .model-structure{padding:0;margin:0;background:transparent;border:0;box-shadow:none}
.map-only .model-structure>.subsection-head,.map-only .model-structure>.section-note,.map-only .map-launch{display:none}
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
@media print{.map-launch{display:none}.map-only .map-window{color:#143b36;padding:0}.map-only .map-window-header h1{color:#143b36}.map-only .map-stage{height:auto;min-height:0}}
@media print{.map-tools,.map-sidebar,.map-legend{display:none!important}.map-shell{display:block;background:white;border-color:#aaa;box-shadow:none}.map-stage{height:auto;background:white}.map-svg{height:auto;max-height:650px}.map-svg text,.map-svg .map-key-label,.map-svg .map-ref-label{fill:#143b36}.map-table .map-card,.map-card-icon,.map-origin .map-card-icon,.map-card-ref{fill:white;stroke:#52636f}.map-icon-grid,.map-origin .map-icon-grid,.map-card-divider,.map-field-icon{stroke:#52636f}.map-edge-line{stroke:#52636f}.map-review-badge{fill:white;stroke:#7a4c00}.map-svg .map-review-label{fill:#7a4c00}.map-svg .map-table-name{fill:#143b36}.map-svg .map-table-count,.map-svg .map-key-empty{fill:#52636f}}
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
    svg.addEventListener('wheel', event => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoom(event.deltaY > 0 ? 1.12 : .89);
    }, { passive: false });
    svg.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('[data-map-target]')) return;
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
