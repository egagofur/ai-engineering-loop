<script>
  // Draws a scene prepared by sceneToSvg(). Colours are SVG attributes.
  let { drawing, width = null, height = null, label = 'Drawing' } = $props();
</script>

<svg class="xdraw" viewBox={drawing.viewBox} width={width || drawing.width} height={height || drawing.height} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
  <rect class="xdraw__paper" x={drawing.viewBox.split(' ')[0]} y={drawing.viewBox.split(' ')[1]} width={drawing.width} height={drawing.height} fill={drawing.background} />
  {#each drawing.shapes as shape, index (shape.id + index)}
    {#if shape.kind === 'rect'}
      <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} fill={shape.fill} fill-opacity={shape.fillOpacity} stroke={shape.stroke} stroke-width={shape.strokeWidth} stroke-dasharray={shape.dash} opacity={shape.opacity} transform={shape.transform} />
    {:else if shape.kind === 'ellipse'}
      <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} fill={shape.fill} fill-opacity={shape.fillOpacity} stroke={shape.stroke} stroke-width={shape.strokeWidth} stroke-dasharray={shape.dash} opacity={shape.opacity} transform={shape.transform} />
    {:else if shape.kind === 'path'}
      <path d={shape.d} fill={shape.fill} fill-opacity={shape.fillOpacity} stroke={shape.stroke} stroke-width={shape.strokeWidth} stroke-dasharray={shape.dash} stroke-linecap="round" stroke-linejoin="round" opacity={shape.opacity} transform={shape.transform} />
    {:else if shape.kind === 'text'}
      <text x={shape.x} font-size={shape.fontSize} font-family={shape.font} fill={shape.stroke} text-anchor={shape.anchor} opacity={shape.opacity} transform={shape.transform}>{#each shape.lines as line, lineIndex (lineIndex)}<tspan x={shape.x} y={line.y}>{line.text}</tspan>{/each}</text>
    {:else if shape.kind === 'image'}
      <image href={shape.href} x={shape.x} y={shape.y} width={shape.width} height={shape.height} opacity={shape.opacity} transform={shape.transform} />
    {/if}
  {/each}
</svg>
