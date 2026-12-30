const PATHS = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  undo: 'M9 7 4.5 11.5 9 16M5 11.5h9a5 5 0 0 1 0 10h-2', redo: 'M15 7l4.5 4.5L15 16M19 11.5h-9a5 5 0 0 0 0 10h2',
  split: 'M12 3v18M4 8h4v8H4zM16 8h4v8h-4z', trash: 'M5 7h14M10 4h4M7 7l1 13h8l1-13', ripple: 'M4 6v12M20 6v12M8 12h8M11 9l-3 3 3 3M13 9l3 3-3 3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1', magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4M14 8h4',
  plus: 'M12 5v14M5 12h14', eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  eyeOff: 'M4 4l16 16M9.5 6A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.6M6 7.5A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 3.5-.7',
  sound: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11', mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5',
  back: 'M14 6l-6 6 6 6', next: 'M10 6l6 6-6 6', join: 'M4 6v12l8-6zM20 6v12l-8-6z', close: 'M6 6l12 12M18 6L6 18', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4', music: 'M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  media: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4', text: 'M5 7V5h14v2M12 5v14M9 19h6',
  captions: 'M3.5 5.5h17v13h-17zM7 14.5h4M13.5 14.5H17M7 11h2M11.5 11H17', voice: 'M12 3.5a2.8 2.8 0 0 1 2.8 2.8v5a2.8 2.8 0 0 1-5.6 0v-5A2.8 2.8 0 0 1 12 3.5zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5v3M9 20.5h6',
  frame: 'M7 3v14h14M3 7h14v14', color: 'M12 3.5a8.5 8.5 0 1 0 0 17zM12 3.5a8.5 8.5 0 0 1 0 17', speed: 'M4.5 17.5a8.5 8.5 0 1 1 15 0M12 14l4-5M12 15.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z',
  words: 'M4 6h10M17.5 6H20M4 11h4M11 11h9M4 16h8M4 20h5M15 15.5l5 5M20 15.5l-5 5', stickers: 'M12 3.5a8.5 8.5 0 1 0 8.5 8.5L12 3.5zM12 3.5V9a3 3 0 0 0 3 3h5.5M8.5 14.5a4.5 4.5 0 0 0 5 1.8M8.3 10.3h.01',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3', unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.7-1.4', flag: 'M6 21V4M6 4.5h11l-2.5 4 2.5 4H6', paste: 'M8 5H5v15h14V5h-3M8 3.5h8v4H8zM9 12h6M9 16h4',
  look: 'M14 4l6 6-3 1-7 7H6v-4l7-7zM4 21h9', detach: 'M4 5h16v6H4zM8 5v6M16 5v6M6 17v2M9 15.5v5M12 16.5v3M15 15v6M18 17v2',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', chevron: 'M9 6l6 6-6 6', keys: 'M3 6.5h18v11H3zM6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8', upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 15v4.5h15V15',
  phone: 'M7 3h10v18H7zM10.5 18h3', settings: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  magic: 'M5 19 15 9M13 7l4 4M18.5 3v4M16.5 5h4M6 5v3M4.5 6.5h3M19 14v3M17.5 15.5h3',
  start: 'M6 5v14M18 5.5v13L9 12z', flip: 'M12 3v18M9 7v10H3zM15 7v10h6z',
}
export type IconName = keyof typeof PATHS

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const solid = name === 'play' || name === 'pause'
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={solid ? 'currentColor' : 'none'} stroke={solid ? 'none' : 'currentColor'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}

export function IconButton(props: { icon: IconName; label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; size?: number; guide?: string }) {
  return (
    <button type="button" className="icon-button" title={props.label} aria-label={props.label} aria-pressed={props.pressed} disabled={props.disabled} data-guide={props.guide} onClick={props.onClick}>
      <Icon name={props.icon} size={props.size} />
    </button>
  )
}
