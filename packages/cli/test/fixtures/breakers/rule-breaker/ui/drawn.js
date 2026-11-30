// A component's module as the page mounts it.
export function mount(root, host) {
  root.textContent = host.text
  return { update: (next) => (root.textContent = next.text), unmount: () => root.replaceChildren() }
}
