import dagre from'../vendor/dagre/dagre.js';import type{PackagePaperMapRecord}from'../../shared/package-map-api';
/** Only display coordinates change. Dagre handles branches, cycles and components. */
export function packageMapProjection(graph:PackagePaperMapRecord['graph'],layout:'original'|'relations'){
 if(layout==='original')return graph;
 const g=new dagre.graphlib.Graph({multigraph:true});g.setGraph({rankdir:'LR',ranksep:100,nodesep:52,marginx:24,marginy:24});g.setDefaultEdgeLabel(()=>({}));
 for(const n of graph.nodes)g.setNode(n.id,{width:n.width,height:n.height});
 for(const edge of graph.edges)g.setEdge(edge.source,edge.target,{weight:edge.kind==='related'?1:2},edge.id);
 dagre.layout(g);return{...graph,nodes:graph.nodes.map(n=>{const p=g.node(n.id);if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))throw Error('Map display layout unavailable');return{...n,x:p.x-n.width/2,y:p.y-n.height/2};})};
}
