import { useEffect, useRef, useState } from 'react'
import type { HandCurlState, HandSide } from './handCurlTuner.ts'
import {
  DEFAULT_PROP_DELTA,
  computeMultiPropLocalTrsSnapshot,
  isPropDeltaDefault,
  wrapDegrees,
  type PropBaseTransform,
  type PropTransformDelta,
  type TunablePropName,
} from './propTuner.ts'

interface PropTunerPanelProps {
  modelId: string
  propNames: readonly TunablePropName[]
  activePropName: TunablePropName | null
  basePropMap: ReadonlyMap<TunablePropName, PropBaseTransform>
  allDeltas: Readonly<Partial<Record<TunablePropName, PropTransformDelta>>>
  showAxes: boolean
  handCurl: HandCurlState
  baseHandCurl: HandCurlState
  hasHandSide: Readonly<Record<HandSide, boolean>>
  onSelectProp: (name: TunablePropName) => void
  onChangeDelta: (next: PropTransformDelta) => void
  onChangeHandCurl: (next: HandCurlState) => void
  onReset: () => void
  onToggleAxes: () => void
  onClose: () => void
}

const AXIS_CONFIG: readonly {
  index: 0 | 1 | 2
  label: string
  rotLabel: string
  color: string
}[] = [
  { index: 0, label: 'X', rotLabel: 'RX', color: '#ff6b6b' },
  { index: 1, label: 'Y', rotLabel: 'RY', color: '#5ee898' },
  { index: 2, label: 'Z', rotLabel: 'RZ', color: '#5eb8ff' },
]

const HAND_SIDES: readonly { side: HandSide; label: string }[] = [
  { side: 'left', label: 'Left' },
  { side: 'right', label: 'Right' },
]

export function PropTunerPanel({
  modelId,
  propNames,
  activePropName,
  basePropMap,
  allDeltas,
  showAxes,
  handCurl,
  baseHandCurl,
  hasHandSide,
  onSelectProp,
  onChangeDelta,
  onChangeHandCurl,
  onReset,
  onToggleAxes,
  onClose,
}: PropTunerPanelProps) {
  const baseTransform = activePropName ? (basePropMap.get(activePropName) ?? null) : null
  const delta = activePropName
    ? (allDeltas[activePropName] ?? DEFAULT_PROP_DELTA)
    : DEFAULT_PROP_DELTA
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const updatePan = (axis: 0 | 1 | 2, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    const nextPan: [number, number, number] = [delta.pan[0], delta.pan[1], delta.pan[2]]
    nextPan[axis] = Math.round(rawValue * 1000) / 1000
    onChangeDelta({ ...delta, pan: nextPan })
  }

  const updateRot = (axis: 0 | 1 | 2, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    const nextRot: [number, number, number] = [delta.rotDeg[0], delta.rotDeg[1], delta.rotDeg[2]]
    nextRot[axis] = wrapDegrees(rawValue)
    onChangeDelta({ ...delta, rotDeg: nextRot })
  }

  const updateScale = (rawValue: number) => {
    if (!Number.isFinite(rawValue) || rawValue <= 0) return
    onChangeDelta({ ...delta, scale: Math.round(rawValue * 1000) / 1000 })
  }

  const updateHandCurl = (side: HandSide, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    const clamped = Math.round(Math.max(0, Math.min(1.5, rawValue)) * 1000) / 1000
    onChangeHandCurl({ ...handCurl, [side]: clamped })
  }

  const modifiedPropCount = propNames.reduce(
    (count, name) => count + (isPropDeltaDefault(allDeltas[name] ?? DEFAULT_PROP_DELTA) ? 0 : 1),
    0,
  )
  const hasAnyHand = hasHandSide.left || hasHandSide.right
  const canCopy = Boolean((activePropName && baseTransform) || hasAnyHand)

  const handleCopyTransform = () => {
    if (!canCopy) return
    const payload =
      basePropMap.size > 0
        ? (computeMultiPropLocalTrsSnapshot(
            modelId,
            basePropMap,
            allDeltas,
            activePropName,
            handCurl,
          ) ?? {
            modelId,
            handCurl: {
              left: Math.round(handCurl.left * 1000) / 1000,
              right: Math.round(handCurl.right * 1000) / 1000,
            },
          })
        : {
            modelId,
            handCurl: {
              left: Math.round(handCurl.left * 1000) / 1000,
              right: Math.round(handCurl.right * 1000) / 1000,
            },
          }
    const json = JSON.stringify(payload, null, 2)
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(json)
        .then(() => {
          setCopyStatus('copied')
          copyTimerRef.current = window.setTimeout(() => setCopyStatus('idle'), 1800)
        })
        .catch(() => {
          setCopyStatus('failed')
          copyTimerRef.current = window.setTimeout(() => setCopyStatus('idle'), 2200)
        })
    } else {
      setCopyStatus('failed')
      copyTimerRef.current = window.setTimeout(() => setCopyStatus('idle'), 2200)
    }
  }

  const propIsDefault = isPropDeltaDefault(delta)

  const curlIsDefault =
    Math.abs(handCurl.left - baseHandCurl.left) < 1e-4 &&
    Math.abs(handCurl.right - baseHandCurl.right) < 1e-4

  const isDefault = (!activePropName || propIsDefault) && curlIsDefault
  const matchedHandSide: HandSide | null =
    activePropName?.includes('Left') || baseTransform?.parentBoneName.includes('Left')
      ? 'left'
      : activePropName?.includes('Right') || baseTransform?.parentBoneName.includes('Right')
        ? 'right'
        : null

  return (
    <div
      style={{
        position: 'absolute',
        top: 64,
        right: 12,
        width: 186,
        maxHeight: 'calc(100vh - 124px)',
        overflowY: 'auto',
        padding: '7px 8px',
        borderRadius: '10px',
        background: 'rgba(20, 24, 34, 0.88)',
        color: '#f4f7fb',
        backdropFilter: 'blur(8px)',
        pointerEvents: 'auto',
        fontSize: '11px',
        display: 'flex',
        flexDirection: 'column',
        gap: '5px',
        border: '1px solid rgba(255,255,255,0.12)',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong style={{ color: '#f3be4e', fontSize: '11px' }}>Prop Tuner</strong>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {activePropName ? (
            <button
              type="button"
              onClick={onToggleAxes}
              title="Show RGB local axes on selected prop"
              style={{
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '4px',
                padding: '1px 7px',
                cursor: 'pointer',
                fontSize: '10px',
                fontWeight: 600,
                background: showAxes ? '#5eb8ff' : 'rgba(255,255,255,0.08)',
                color: showAxes ? '#071724' : '#eef2f9',
              }}
            >
              Axes
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Close Prop Tuner"
            onClick={onClose}
            style={{
              border: '1px solid rgba(255,255,255,0.18)',
              borderRadius: '4px',
              padding: '0 6px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 700,
              lineHeight: 1.3,
              background: 'rgba(255,255,255,0.08)',
              color: '#eef2f9',
            }}
          >
            ×
          </button>
        </div>
      </div>

      {/* Prop selector dropdown */}
      {propNames.length > 0 ? (
        <select
          aria-label="Select detached mesh to tune"
          value={activePropName ?? ''}
          onChange={(e) => onSelectProp(e.target.value)}
          style={{
            width: '100%',
            border: '1px solid rgba(255,255,255,0.24)',
            borderRadius: '5px',
            padding: '4px 6px',
            background: '#1b2232',
            color: '#eef2f9',
            fontSize: '10px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {propNames.map((name) => {
            const modified = !isPropDeltaDefault(allDeltas[name] ?? DEFAULT_PROP_DELTA)
            return (
              <option key={name} value={name}>
                {modified ? `• ${name}` : name}
              </option>
            )
          })}
        </select>
      ) : null}

      {baseTransform ? (
        <div
          style={{
            fontSize: '10px',
            color: '#9fb0cc',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={baseTransform.parentBoneName}
        >
          Bone: <span style={{ color: '#dbe4f3' }}>{baseTransform.parentBoneName}</span>
        </div>
      ) : null}

      {/* Hand Grip Curl */}
      {hasAnyHand ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '3px',
            paddingTop: '4px',
            borderTop: '1px solid rgba(255,255,255,0.12)',
          }}
        >
          <span style={{ color: '#cfd9eb', fontWeight: 600, fontSize: '10px' }}>
            Hand Grip Curl
          </span>
          {HAND_SIDES.map(({ side, label }) => {
            if (!hasHandSide[side]) return null
            const isMatched = matchedHandSide === side
            return (
              <div key={side} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <span
                    style={{
                      width: 28,
                      fontSize: '10px',
                      fontWeight: 700,
                      color: isMatched ? '#5ee898' : '#cfd9eb',
                    }}
                  >
                    {label}
                  </span>
                  <input
                    type="range"
                    aria-label={`${label} hand grip curl`}
                    min={0}
                    max={1.5}
                    step={0.01}
                    value={handCurl[side]}
                    onChange={(e) => updateHandCurl(side, Number.parseFloat(e.target.value))}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      accentColor: isMatched ? '#5ee898' : '#f3be4e',
                      cursor: 'pointer',
                    }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '3px' }}>
                  {[
                    { name: 'Open', val: 0 },
                    { name: 'Fist', val: 1 },
                  ].map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => updateHandCurl(side, preset.val)}
                      style={{
                        border: '1px solid rgba(255,255,255,0.16)',
                        borderRadius: '3px',
                        padding: '0 5px',
                        cursor: 'pointer',
                        fontSize: '9px',
                        background:
                          Math.abs(handCurl[side] - preset.val) < 0.01
                            ? 'rgba(94, 232, 152, 0.25)'
                            : 'rgba(255,255,255,0.07)',
                        color: '#cfd9eb',
                      }}
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {activePropName ? (
        <>
          {/* Pan (m) */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
              paddingTop: '4px',
              borderTop: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            <span style={{ color: '#cfd9eb', fontWeight: 600, fontSize: '10px' }}>Pan (m)</span>
            {AXIS_CONFIG.map((axis) => (
              <div key={axis.label} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                <span style={{ width: 16, fontSize: '10px', fontWeight: 700, color: axis.color }}>
                  {axis.label}
                </span>
                <input
                  type="range"
                  aria-label={`Pan ${axis.label}`}
                  min={-0.5}
                  max={0.5}
                  step={0.005}
                  value={delta.pan[axis.index]}
                  onChange={(e) => updatePan(axis.index, Number.parseFloat(e.target.value))}
                  style={{ flex: 1, minWidth: 0, accentColor: axis.color, cursor: 'pointer' }}
                />
              </div>
            ))}
          </div>

          {/* Rotate (°) */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
              paddingTop: '4px',
              borderTop: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            <span style={{ color: '#cfd9eb', fontWeight: 600, fontSize: '10px' }}>Rotate (°)</span>
            {AXIS_CONFIG.map((axis) => (
              <div
                key={axis.rotLabel}
                style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <span style={{ width: 16, fontSize: '10px', fontWeight: 700, color: axis.color }}>
                    {axis.rotLabel}
                  </span>
                  <input
                    type="range"
                    aria-label={`Rotate ${axis.rotLabel}`}
                    min={-180}
                    max={180}
                    step={1}
                    value={delta.rotDeg[axis.index]}
                    onChange={(e) => updateRot(axis.index, Number.parseFloat(e.target.value))}
                    style={{ flex: 1, minWidth: 0, accentColor: axis.color, cursor: 'pointer' }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '3px' }}>
                  {[-90, 90, 180].map((stepDeg) => (
                    <button
                      key={stepDeg}
                      type="button"
                      onClick={() => updateRot(axis.index, delta.rotDeg[axis.index] + stepDeg)}
                      style={{
                        border: '1px solid rgba(255,255,255,0.16)',
                        borderRadius: '3px',
                        padding: '0 5px',
                        cursor: 'pointer',
                        fontSize: '9px',
                        background: 'rgba(255,255,255,0.07)',
                        color: '#cfd9eb',
                      }}
                    >
                      {stepDeg > 0 ? `+${stepDeg}°` : `${stepDeg}°`}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Scale */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              paddingTop: '4px',
              borderTop: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            <span style={{ width: 28, color: '#cfd9eb', fontWeight: 600, fontSize: '10px' }}>
              Scale
            </span>
            <input
              type="range"
              aria-label="Scale prop"
              min={0.4}
              max={2.0}
              step={0.01}
              value={delta.scale}
              onChange={(e) => updateScale(Number.parseFloat(e.target.value))}
              style={{ flex: 1, minWidth: 0, accentColor: '#f3be4e', cursor: 'pointer' }}
            />
          </div>
        </>
      ) : null}

      {/* Footer Actions */}
      <div
        style={{
          display: 'flex',
          gap: '5px',
          paddingTop: '5px',
          borderTop: '1px solid rgba(255,255,255,0.12)',
        }}
      >
        <button
          type="button"
          disabled={isDefault}
          onClick={onReset}
          style={{
            flex: 1,
            border: '1px solid rgba(255,255,255,0.18)',
            borderRadius: '4px',
            padding: '4px 6px',
            cursor: isDefault ? 'not-allowed' : 'pointer',
            opacity: isDefault ? 0.45 : 1,
            fontSize: '10px',
            fontWeight: 600,
            background: 'rgba(255,255,255,0.08)',
            color: '#eef2f9',
          }}
        >
          Reset
        </button>
        <button
          type="button"
          disabled={!canCopy}
          onClick={handleCopyTransform}
          style={{
            flex: 2,
            border: '1px solid rgba(255,255,255,0.18)',
            borderRadius: '4px',
            padding: '4px 6px',
            cursor: canCopy ? 'pointer' : 'not-allowed',
            fontSize: '10px',
            fontWeight: 700,
            background: copyStatus === 'copied' ? '#5ee898' : '#f3be4e',
            color: '#1b1407',
          }}
        >
          {copyStatus === 'copied'
            ? 'Copied!'
            : copyStatus === 'failed'
              ? 'Blocked'
              : modifiedPropCount >= 2
                ? `Copy (${modifiedPropCount})`
                : 'Copy'}
        </button>
      </div>
    </div>
  )
}
