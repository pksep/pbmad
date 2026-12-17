export interface LayoutInput {
  id: string;
  needs: string[];
  height: number;
}

export interface LayoutNode {
  id: string;
  layer: number;
  x: number;
  y: number;
  width: number;
  height: number;
  portY: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
  points: Array<[number, number]>;
}

export interface GraphLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

export interface LayoutOptions {
  nodeWidth: number;
  gapX: number;
  gapY: number;
  padding: number;
  portOffset: number;
}

export const DEFAULT_LAYOUT_OPTIONS: LayoutOptions = {
  nodeWidth: 264,
  gapX: 72,
  gapY: 24,
  padding: 36,
  portOffset: 20,
};

export function computeLayout(inputs: LayoutInput[], options: LayoutOptions = DEFAULT_LAYOUT_OPTIONS): GraphLayout {
  const byId = new Map(inputs.map((input) => [input.id, input]));
  const declarationOrder = new Map(inputs.map((input, index) => [input.id, index]));
  const layers = buildLayers(inputs, byId, declarationOrder);
  const layerHeights = layers.map(
    (layer) => layer.reduce((sum, input) => sum + input.height, 0) + options.gapY * Math.max(0, layer.length - 1),
  );
  const maxHeight = Math.max(0, ...layerHeights);

  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];
  const positions = new Map<string, LayoutNode>();

  layers.forEach((layer, layerIndex) => {
    const x = options.padding + layerIndex * (options.nodeWidth + options.gapX);
    let y = options.padding + (maxHeight - (layerHeights[layerIndex] ?? 0)) / 2;

    for (const input of layer) {
      const node: LayoutNode = {
        id: input.id,
        layer: layerIndex,
        x,
        y,
        width: options.nodeWidth,
        height: input.height,
        portY: y + Math.min(options.portOffset, input.height / 2),
      };

      nodes.push(node);
      positions.set(input.id, node);
      y += input.height + options.gapY;
    }
  });

  for (const input of inputs) {
    const target = positions.get(input.id);

    if (target === undefined) {
      continue;
    }

    for (const need of input.needs) {
      const source = positions.get(need);

      if (source === undefined) {
        continue;
      }

      const sourceX = source.x + source.width;
      const targetX = target.x;
      const middleX = (sourceX + targetX) / 2;

      edges.push({
        from: need,
        to: input.id,
        points: [
          [sourceX, source.portY],
          [middleX, source.portY],
          [middleX, target.portY],
          [targetX, target.portY],
        ],
      });
    }
  }

  const width = options.padding * 2 + layers.length * options.nodeWidth + Math.max(0, layers.length - 1) * options.gapX;

  return { nodes, edges, width, height: options.padding * 2 + maxHeight };
}

function buildLayers(
  inputs: LayoutInput[],
  byId: Map<string, LayoutInput>,
  declarationOrder: Map<string, number>,
): LayoutInput[][] {
  const layerOf = new Map<string, number>();
  const visiting = new Set<string>();

  const computeLayer = (id: string): number => {
    const cached = layerOf.get(id);

    if (cached !== undefined) {
      return cached;
    }

    if (visiting.has(id)) {
      return 0;
    }

    visiting.add(id);

    let layer = 0;

    for (const need of byId.get(id)?.needs ?? []) {
      if (byId.has(need)) {
        layer = Math.max(layer, computeLayer(need) + 1);
      }
    }

    visiting.delete(id);
    layerOf.set(id, layer);

    return layer;
  };

  let layers: LayoutInput[][] = [];

  for (const input of inputs) {
    const layer = computeLayer(input.id);

    layers[layer] = [...(layers[layer] ?? []), input];
  }

  // При циклах зависимостей в массиве слоёв остаются пропуски — уплотняем его.
  layers = layers.filter((layer) => layer !== undefined);

  const position = new Map<string, number>();

  const assignPositions = (): void => {
    for (const layer of layers) {
      layer.forEach((input, index) => position.set(input.id, index));
    }
  };

  const orderOf = (input: LayoutInput): number => declarationOrder.get(input.id) ?? 0;

  const barycenter = (input: LayoutInput): number => {
    const predecessors = input.needs.filter((need) => position.has(need));

    if (predecessors.length === 0) {
      return orderOf(input);
    }

    const total = predecessors.reduce((sum, need) => sum + (position.get(need) ?? 0), 0);

    return total / predecessors.length;
  };

  assignPositions();

  for (let sweep = 0; sweep < 4; sweep += 1) {
    for (let layerIndex = 1; layerIndex < layers.length; layerIndex += 1) {
      const layer = layers[layerIndex];

      if (layer === undefined || layer.length < 2) {
        continue;
      }

      layers[layerIndex] = [...layer].sort(
        (a, b) => barycenter(a) - barycenter(b) || orderOf(a) - orderOf(b),
      );

      assignPositions();
    }
  }

  return layers;
}
