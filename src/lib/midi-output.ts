export type MidiPortInfo = {
  id: string;
  name: string;
};

/**
 * Which output the picker shows. Only a port the person picked is remembered. With
 * the ML10X unplugged another device stands in, and must give way when it is back.
 */
export function chooseOutput(
  ports: readonly MidiPortInfo[],
  options: { current: string | null; picked: string | null; connected: boolean },
): string | null {
  const present = (id: string | null) => (id !== null && ports.some((port) => port.id === id) ? id : null);
  return (
    (options.connected ? present(options.current) : null) ??
    present(options.picked) ??
    ports.find((port) => /ml10x/i.test(port.name))?.id ??
    present(options.current) ??
    ports[0]?.id ??
    null
  );
}
