import { Icon, IconButton, Text } from '../../ui'
import { inkFor, type Swatch } from './palette'
import { useSwatches } from './useSwatches'
import './SwatchesApp.css'

interface SwatchColumnProps {
  swatch: Swatch
  copied: boolean
  onToggleLock: () => void
  onCopy: () => void
}

function SwatchColumn({
  swatch,
  copied,
  onToggleLock,
  onCopy
}: SwatchColumnProps): React.JSX.Element {
  const hex = swatch.hex.toUpperCase()
  return (
    <div
      className={`moki-swatch moki-swatch--${inkFor(swatch.hex)}`}
      style={{ background: swatch.hex }}
      data-testid="swatch"
      data-locked={swatch.locked}
    >
      <div className="moki-swatch-tools">
        <IconButton
          icon={copied ? 'check' : 'copy'}
          label={copied ? `Copied ${hex}` : `Copy ${hex}`}
          iconSize={16}
          size="sm"
          onClick={onCopy}
        />
        <IconButton
          icon={swatch.locked ? 'lock' : 'unlock'}
          label={swatch.locked ? `Unlock ${hex}` : `Lock ${hex}`}
          aria-pressed={swatch.locked}
          iconSize={16}
          size="sm"
          onClick={onToggleLock}
          className={swatch.locked ? 'moki-swatch-locked' : undefined}
        />
      </div>
      <button type="button" className="moki-swatch-hex" onClick={onCopy} title="Copy hex">
        <Text variant="title" tone="inherit">
          {hex.slice(1)}
        </Text>
      </button>
    </div>
  )
}

/* Swatches app: a row of five harmonious colours. Space re-rolls the
 * unlocked ones; each swatch can be locked and its hex copied. */
export function SwatchesApp(): React.JSX.Element {
  const { swatches, copiedIndex, generate, toggleLock, copy } = useSwatches()

  return (
    <div className="moki-swatches">
      <div className="moki-swatches-row" role="list" aria-label="Palette">
        {swatches.map((swatch, i) => (
          <div role="listitem" key={i} className="moki-swatches-cell">
            <SwatchColumn
              swatch={swatch}
              copied={copiedIndex === i}
              onToggleLock={() => toggleLock(i)}
              onCopy={() => copy(i)}
            />
          </div>
        ))}
      </div>
      <div className="moki-swatches-foot">
        <button type="button" className="moki-swatches-generate" onClick={generate}>
          <Icon name="shuffle" size={16} />
          <Text variant="control">Generate</Text>
        </button>
        <Text variant="small">Press space for a new palette</Text>
      </div>
    </div>
  )
}
