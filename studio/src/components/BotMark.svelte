<script>
  // The AEL bot: a round body with two tall capsule eyes set right of centre.
  let { size = 40, label = null } = $props();
</script>

<svg class="botmark" width={size} height={size} viewBox="0 0 40 40" role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'} focusable="false">
  <circle class="botmark__body" cx="20" cy="20" r="18" />
  <path class="botmark__shine" d="M9.5 14.5a11 11 0 0 1 7-7" />
  <rect class="botmark__eye" x="19.5" y="13" width="4.6" height="10.5" rx="2.3" />
  <rect class="botmark__eye" x="27" y="13" width="4.6" height="10.5" rx="2.3" />
</svg>
