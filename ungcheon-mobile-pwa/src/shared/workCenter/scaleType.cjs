// Scale fixed type in app styles, including Tailwind's pixel utilities. Relative
// sizes inherit the adjustment. Retain element geometry, print and vendor CSS.
module.exports = {
  postcssPlugin: 'ungcheon-text-scale',
  OnceExit(root) {
    const file = root.source?.input.file || ''
    if (!/[\\/]src[\\/]/.test(file) || /[\\/]node_modules[\\/]/.test(file)) return
    root.walkDecls(/^(font-size|line-height)$/, decl => {
      if (!/^(?:[\d.]+(?:px|rem)|clamp\([^;]*\))$/.test(decl.value)) return
      if (decl.prop === 'line-height' && !decl.parent.some(child => child.prop === 'font-size')) return
      decl.value = 'calc(' + decl.value + ' * var(--uc-text-scale, 1))'
    })
  }
}
