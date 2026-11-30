import { useEffect, useRef, useState } from 'react'
import ForceGraph3D from '3d-force-graph'
import * as THREE from 'three'
import { forceX, forceY, forceZ } from 'd3-force-3d'
import { getFullGraph, errorMessage } from './api'
import { TYPES, typeOf } from './lib/format'

const DIM = '#334155'
const ENTITY = '#2dd4bf'     // files that mention the same person / place / date
const SIMILAR = '#818cf8'    // files that are close in meaning (embedding similarity)

// Small always-visible file name under each node (canvas texture sprite)
const labelSprite = (text, bright) => {
  const t = text.length > 22 ? text.slice(0, 20) + '…' : text
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d')
  const font = '600 28px "DM Sans", sans-serif'
  ctx.font = font
  c.width = Math.ceil(ctx.measureText(t).width) + 16
  c.height = 40
  ctx.font = font
  ctx.fillStyle = bright ? '#ffffff' : 'rgba(203,213,225,0.75)'
  ctx.textBaseline = 'middle'
  ctx.fillText(t, 8, 20)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }))
  sprite.scale.set(c.width / 5, c.height / 5, 1)
  return sprite
}

const escapeHtml = (s = '') => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

const tooltip = (node) => {
  const t = typeOf(node.doc_type)
  return `<div style="font-family:'DM Sans',sans-serif;background:#0b1220;border:1px solid rgba(148,163,184,.25);padding:8px 10px;border-radius:10px;max-width:260px;box-shadow:0 10px 30px rgba(0,0,0,.4)">
    <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.08em;color:${t.color}">● ${t.short}</div>
    <div style="font-size:12px;font-weight:600;color:#f1f5f9;margin-top:2px;word-break:break-word">${escapeHtml(node.label || '')}</div>
  </div>`
}

/**
 * 3D entity network, rendered as a dark "observatory" panel.
 *  - refreshKey: bump it (after uploads / deletes) to re-fetch the graph
 *  - searchResults: results to light up (everything else dims)
 */
const GraphView = ({ searchResults = [], onNodeClick, refreshKey = 0, height = 520 }) => {
  const containerRef = useRef(null)
  const graphRef = useRef(null)
  const highlightRef = useRef(new Set())
  const onNodeClickRef = useRef(onNodeClick)
  const [graphData, setGraphData] = useState({ nodes: [], links: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => { onNodeClickRef.current = onNodeClick }, [onNodeClick])

  // Fetch graph data on mount and whenever refreshKey changes
  useEffect(() => {
    let cancelled = false
    getFullGraph()
      .then(({ data }) => {
        if (cancelled) return
        setGraphData({ nodes: data?.nodes || [], links: data?.links || [] })
        setError(null)
      })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load the network')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [refreshKey])

  const colorFor = (node) => {
    const hl = highlightRef.current
    if (hl.size && !hl.has(node.id)) return DIM
    return typeOf(node.doc_type).color
  }
  const sizeFor = (node) => (1 + (node.degree || 0) * 0.45) * (highlightRef.current.has(node.id) ? 2.6 : 1)
  const labelFor = (node) => {
    const hl = highlightRef.current
    const sprite = labelSprite(node.label || '', hl.has(node.id))
    sprite.position.y = -(6 * Math.cbrt(sizeFor(node)) + 5)
    sprite.material.opacity = hl.size && !hl.has(node.id) ? 0.25 : 1
    return sprite
  }
  const linkColorFor = (l) => {
    if (highlightRef.current.size && !linkActive(l)) return '#1e293b'
    return l.kind === 'similar' ? SIMILAR : ENTITY
  }
  const linkWidthFor = (l) => {
    const base = l.kind === 'similar' ? 0.4 + Math.max(0, (l.weight || 0) - 0.4) * 4 : Math.min(3, 0.9 + (l.weight || 1) * 0.5)
    return base * (linkActive(l) ? 1.8 : 1)
  }
  const linkActive = (l) => {
    const hl = highlightRef.current
    const s = typeof l.source === 'object' ? l.source.id : l.source
    const t = typeof l.target === 'object' ? l.target.id : l.target
    return hl.has(s) || hl.has(t)
  }

  // Build the 3D graph once per dataset (NOT on every search)
  useEffect(() => {
    const el = containerRef.current
    if (!el || graphData.nodes.length === 0) return

    const data = {
      nodes: graphData.nodes.map(n => ({ ...n })),
      links: graphData.links.map(l => ({ ...l })),
    }

    const Graph = ForceGraph3D()(el)
      .width(el.clientWidth || 800)
      .height(el.clientHeight || height)
      .backgroundColor('rgba(0,0,0,0)')
      .showNavInfo(false)
      .graphData(data)
      .nodeLabel(tooltip)
      .nodeColor(colorFor)
      .nodeVal(sizeFor)
      .nodeOpacity(0.95)
      .nodeResolution(20)
      .nodeRelSize(6)
      .nodeThreeObject(labelFor)
      .nodeThreeObjectExtend(true)
      .linkColor(linkColorFor)
      .linkOpacity(0.7)
      .linkWidth(linkWidthFor)
      .linkLabel(l => `<span style="font-family:'JetBrains Mono',monospace;font-size:11px;background:#0b1220;border:1px solid rgba(148,163,184,.25);color:${l.kind === 'similar' ? SIMILAR : ENTITY};padding:3px 7px;border-radius:6px">${l.kind === 'similar' ? 'similar content' : 'shared'} · ${escapeHtml(l.label || '')}</span>`)
      .linkDirectionalParticles(l => (linkActive(l) ? 3 : l.kind === 'entity' ? 1 : 0))
      .linkDirectionalParticleSpeed(0.004)
      .linkDirectionalParticleWidth(1.8)
      .linkDirectionalParticleColor(l => (l.kind === 'similar' ? SIMILAR : ENTITY))
      .onNodeHover(node => { el.style.cursor = node ? 'pointer' : 'grab' })
      .onNodeClick(node => {
        onNodeClickRef.current?.(node)
        const distance = 90
        const distRatio = 1 + distance / Math.hypot(node.x || 1, node.y || 1, node.z || 1)
        Graph.cameraPosition(
          { x: (node.x || 1) * distRatio, y: (node.y || 1) * distRatio, z: (node.z || 1) * distRatio },
          node,
          1200
        )
      })

    // Keep isolated files close to the cluster instead of drifting to the edges
    Graph.d3Force('charge')?.strength(-110).distanceMax(250)
    // gentle pull to the centre so separate clusters stay in view
    Graph.d3Force('x', forceX(0).strength(0.025)).d3Force('y', forceY(0).strength(0.025)).d3Force('z', forceZ(0).strength(0.025))
    Graph.d3Force('link')?.distance(l => (l.kind === 'similar' ? 55 - (l.weight || 0) * 30 : 32))

    // Gentle intro: frame everything once the layout settles
    Graph.cooldownTicks(140).onEngineStop(() => Graph.zoomToFit(600, 40))
    const fitTimer = setTimeout(() => Graph.zoomToFit(800, 40), 1800)
    graphRef.current = Graph

    const resizeObserver = new ResizeObserver(() => {
      if (graphRef.current) graphRef.current.width(el.clientWidth).height(el.clientHeight || height)
    })
    resizeObserver.observe(el)

    return () => {
      clearTimeout(fitTimer)
      resizeObserver.disconnect()
      try { Graph._destructor?.() } catch { /* already destroyed */ }
      el.innerHTML = ''
      if (graphRef.current === Graph) graphRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphData])

  // Light up search hits (cheap: re-applies accessors, no rebuild)
  useEffect(() => {
    highlightRef.current = new Set(searchResults.map(r => r.id))
    const g = graphRef.current
    if (!g) return
    g.nodeColor(n => colorFor(n))
      .nodeVal(n => sizeFor(n))
      .nodeThreeObject(labelFor)
      .linkColor(linkColorFor)
      .linkWidth(linkWidthFor)
      .linkDirectionalParticles(l => (linkActive(l) ? 3 : l.kind === 'entity' ? 1 : 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchResults, graphData])

  const counts = graphData.nodes.reduce((acc, n) => { acc[n.doc_type] = (acc[n.doc_type] || 0) + 1; return acc }, {})
  const hits = searchResults.length
  const kindCount = graphData.links.reduce((acc, l) => { acc[l.kind || 'entity'] = (acc[l.kind || 'entity'] || 0) + 1; return acc }, {})

  return (
    <div className="graph-panel relative rounded-3xl overflow-hidden bg-night dot-field-night ring-1 ring-black/5 shadow-[0_30px_60px_-30px_rgb(11_18_32/0.6)]" style={{ height }}>
      {/* canvas */}
      {graphData.nodes.length > 0 && !error && <div ref={containerRef} className="absolute inset-0" />}

      {/* top bar */}
      <div className="absolute top-0 inset-x-0 p-4 sm:p-5 flex items-start gap-3 pointer-events-none">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-signal-bright">Knowledge graph</p>
          <p className="font-display font-bold uppercase text-white text-lg leading-tight mt-0.5">
            {graphData.nodes.length} files <span className="text-slate-500">·</span> {graphData.links.length} links
          </p>
        </div>
        {hits > 0 && (
          <span className="ml-auto font-mono text-[10px] uppercase tracking-wider text-night bg-signal-bright px-2.5 py-1 rounded-full">
            {hits} lit by search
          </span>
        )}
      </div>

      {/* legend */}
      {graphData.nodes.length > 0 && (
        <div className="absolute bottom-0 inset-x-0 p-4 sm:p-5 flex items-end gap-3 pointer-events-none">
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            {Object.values(TYPES).map(t => (
              <span key={t.key} className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full" style={{ background: t.color, boxShadow: `0 0 8px ${t.color}` }} />
                {t.label} <span className="text-slate-600">{counts[t.key] || 0}</span>
              </span>
            ))}
            <span className="flex items-center gap-1.5"><span className="w-4 h-0.5 rounded" style={{ background: ENTITY }} />shared entity <span className="text-slate-600">{kindCount.entity || 0}</span></span>
            <span className="flex items-center gap-1.5"><span className="w-4 h-0.5 rounded" style={{ background: SIMILAR }} />similar content <span className="text-slate-600">{kindCount.similar || 0}</span></span>
          </div>
          <button
            onClick={() => graphRef.current?.zoomToFit(600, 60)}
            className="pointer-events-auto ml-auto h-8 px-3 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 font-mono text-[10px] uppercase tracking-wider"
          >
            Recenter
          </button>
        </div>
      )}

      {/* states */}
      {loading && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="flex items-center gap-3 font-mono text-xs uppercase tracking-widest text-slate-400">
            <span className="w-4 h-4 rounded-full border-2 border-slate-600 border-t-signal-bright animate-spin" />
            mapping network
          </div>
        </div>
      )}
      {!loading && error && (
        <div className="absolute inset-0 grid place-items-center px-8 text-center text-sm text-slate-400">{error}</div>
      )}
      {!loading && !error && graphData.nodes.length === 0 && (
        <div className="absolute inset-0 grid place-items-center px-8 text-center">
          <div>
            <svg className="w-24 h-24 mx-auto mb-4 text-slate-700" viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="20" cy="30" r="6" /><circle cx="75" cy="22" r="8" /><circle cx="55" cy="70" r="7" /><circle cx="25" cy="78" r="5" />
              <path d="M25 33 49 66M70 28 58 63M26 30l41-6M30 76l18-4" strokeDasharray="3 4" />
            </svg>
            <p className="font-display font-bold uppercase text-white">No constellation yet</p>
            <p className="text-sm text-slate-400 mt-1 max-w-xs">Every file you add becomes a star. Files that mention the same person, place or date get connected.</p>
          </div>
        </div>
      )}
    </div>
  )
}

export default GraphView
