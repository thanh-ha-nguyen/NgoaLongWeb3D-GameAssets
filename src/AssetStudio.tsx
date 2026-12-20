import { OrbitControls } from '@react-three/drei'
import { Canvas, useThree } from '@react-three/fiber'
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react'
import { PackedGlbCharacter } from './PackedGlbCharacter.tsx'
import { PropTunerPanel } from './PropTunerPanel.tsx'
import { DEFAULT_HAND_CURL, type HandCurlState, type HandSide } from './handCurlTuner.ts'
import {
  DEFAULT_PROP_DELTA,
  type PropBaseTransform,
  type PropTransformDelta,
  type TunablePropName,
} from './propTuner.ts'
import {
  ASSET_CLIP_BY_ID,
  ASSET_CLIP_CATALOG,
  LOD_TIER_LABELS,
  resolveModelGlbUrl,
  type AssetAnimCategory,
  type AssetClipId,
  type AssetManifestEntry,
  type LodTier,
  type MeshStats,
  type StudioBgMode,
} from './assetCatalog.ts'
import {
  DEFAULT_CAMERA_POS,
  DEFAULT_CAMERA_TARGET,
  resetOrbitCamera,
  zoomOrbitCamera,
} from './cameraControls.ts'
import { createStudioEnvironmentTexture } from './studioEnv.ts'

function StudioEnvironment() {
  const { gl } = useThree()
  const envMap = useMemo(() => createStudioEnvironmentTexture(gl), [gl])

  useEffect(() => {
    return () => {
      envMap.dispose()
    }
  }, [envMap])

  return <primitive object={envMap} attach="environment" />
}

function StudioLights({ bg }: { bg: StudioBgMode }) {
  return (
    <>
      {bg !== 'transparent' ? (
        <color attach="background" args={[bg === 'dark' ? '#13161f' : '#ffffff']} />
      ) : null}
      <hemisphereLight args={['#fff9ee', '#665458', 0.9]} />
      <directionalLight
        position={[3.4, 5.2, 4.6]}
        intensity={2.0}
        color="#fff6e6"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
      />
      <directionalLight position={[-3.6, 2.8, 2.2]} intensity={0.9} color="#dcecff" />
      <directionalLight position={[0.4, 3.2, -4.5]} intensity={1.05} color="#fff1d8" />
      <directionalLight position={[0, -4.0, 0.5]} intensity={0.85} color="#f5e9db" />
    </>
  )
}

const ANIM_CATEGORY_ROWS: ReadonlyArray<{
  category: AssetAnimCategory
  title: string
}> = [
  { category: 'Idle', title: 'Idle' },
  { category: 'Move', title: 'Move' },
  { category: 'Attack', title: 'Attack' },
  { category: 'Skill', title: 'Skilled Attack' },
  { category: 'Hit', title: 'Taking Damage' },
  { category: 'Death', title: 'Death' },
]

const LOD_TIERS: readonly { id: LodTier; label: string }[] = [
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
]

function parseInitialQuery(): {
  modelId: string | null
  clip: AssetClipId
  lod: LodTier
  autoRotate: boolean
  wireframe: boolean
  skeleton: boolean
  bg: StudioBgMode
} {
  if (typeof window === 'undefined') {
    return {
      modelId: null,
      clip: 'Idle_1',
      lod: 'high',
      autoRotate: true,
      wireframe: false,
      skeleton: false,
      bg: 'light',
    }
  }
  const params = new URLSearchParams(window.location.search)
  const rawClip = params.get('clip') as AssetClipId | null
  const clip: AssetClipId =
    rawClip && (rawClip === 't-pose' || rawClip in ASSET_CLIP_BY_ID) ? rawClip : 'Idle_1'
  const rawLod = params.get('lod')
  const lod: LodTier = rawLod === 'medium' || rawLod === 'low' ? rawLod : 'high'
  const rawBg = params.get('bg')
  const bg: StudioBgMode = rawBg === 'dark' || rawBg === 'transparent' ? rawBg : 'light'
  return {
    modelId: params.get('model'),
    clip,
    lod,
    autoRotate: params.get('autoRotate') !== '0',
    wireframe: params.get('wireframe') === '1',
    skeleton: params.get('skeleton') === '1',
    bg,
  }
}

export function AssetStudio() {
  const initial = useMemo(() => parseInitialQuery(), [])
  const controlsRef = useRef<ComponentRef<typeof OrbitControls> | null>(null)

  const [manifest, setManifest] = useState<AssetManifestEntry[] | null>(null)
  const [manifestError, setManifestError] = useState<string | null>(null)
  const [selectedModelId, setSelectedModelId] = useState<string>(initial.modelId ?? '')
  const [clip, setClip] = useState<AssetClipId>(initial.clip)
  const [lod, setLod] = useState<LodTier>(initial.lod)
  const [replayToken, setReplayToken] = useState<number>(0)
  const [paused, setPaused] = useState<boolean>(false)
  const [autoRotate, setAutoRotate] = useState<boolean>(initial.autoRotate)
  const [wireframe, setWireframe] = useState<boolean>(initial.wireframe)
  const [skeleton, setSkeleton] = useState<boolean>(initial.skeleton)
  const [bg, setBg] = useState<StudioBgMode>(initial.bg)

  const [activeStats, setActiveStats] = useState<MeshStats | null>(null)
  const [lodStatsMap, setLodStatsMap] = useState<Readonly<Record<LodTier, MeshStats>> | null>(null)
  const [availableClips, setAvailableClips] = useState<readonly string[]>([])
  const [basePropMap, setBasePropMap] = useState<ReadonlyMap<TunablePropName, PropBaseTransform>>(
    () => new Map(),
  )
  const [animPanelOpen, setAnimPanelOpen] = useState<boolean>(true)
  const [tunerOpen, setTunerOpen] = useState<boolean>(true)
  const [selectedPropOverride, setSelectedPropOverride] = useState<TunablePropName | null>(null)
  const [showPropAxes, setShowPropAxes] = useState<boolean>(true)
  const [propDeltasByModel, setPropDeltasByModel] = useState<
    Record<string, Partial<Record<TunablePropName, PropTransformDelta>>>
  >({})
  const [baseHandCurl, setBaseHandCurl] = useState<HandCurlState>(DEFAULT_HAND_CURL)
  const [hasHandSide, setHasHandSide] = useState<Readonly<Record<HandSide, boolean>>>({
    left: false,
    right: false,
  })
  const [handCurlByModel, setHandCurlByModel] = useState<Record<string, HandCurlState>>({})

  useEffect(() => {
    let cancelled = false
    const base = import.meta.env.BASE_URL.endsWith('/')
      ? import.meta.env.BASE_URL
      : `${import.meta.env.BASE_URL}/`
    fetch(`${base}models/manifest.json`)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading models/manifest.json`)
        }
        return res.json() as Promise<AssetManifestEntry[]>
      })
      .then((entries) => {
        if (cancelled) return
        setManifest(entries)
        if (entries.length > 0) {
          setSelectedModelId((prev) => (entries.some((e) => e.id === prev) ? prev : entries[0].id))
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setManifestError(err instanceof Error ? err.message : String(err))
          setManifest([])
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  const selectedEntry = useMemo(
    () => manifest?.find((e) => e.id === selectedModelId) ?? manifest?.[0] ?? null,
    [manifest, selectedModelId],
  )

  const glbUrl = useMemo(
    () => (selectedEntry ? resolveModelGlbUrl(selectedEntry) : null),
    [selectedEntry],
  )

  const handleStatsReady = useCallback((stats: MeshStats) => setActiveStats(stats), [])
  const handleLodStatsReady = useCallback(
    (statsByLod: Readonly<Record<LodTier, MeshStats>>) => setLodStatsMap(statsByLod),
    [],
  )
  const handleClipListReady = useCallback(
    (names: readonly string[]) => setAvailableClips(names),
    [],
  )
  const handleBasePropsReady = useCallback(
    (baseProps: ReadonlyMap<TunablePropName, PropBaseTransform>) => setBasePropMap(baseProps),
    [],
  )
  const handleHandCurlBaseReady = useCallback(
    (nextBaseCurl: HandCurlState, nextHasSide: Readonly<Record<HandSide, boolean>>) => {
      setBaseHandCurl(nextBaseCurl)
      setHasHandSide(nextHasSide)
    },
    [],
  )

  const handleSelectModel = (id: string) => {
    setSelectedModelId(id)
    setActiveStats(null)
    setLodStatsMap(null)
    setBasePropMap(new Map())
    setSelectedPropOverride(null)
    setBaseHandCurl(DEFAULT_HAND_CURL)
    setHasHandSide({ left: false, right: false })
    setClip('Idle_1')
    setPaused(false)
    setReplayToken((t) => t + 1)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('model', id)
      window.history.replaceState(null, '', url)
    }
  }

  const selectClip = (id: AssetClipId) => {
    setClip(id)
    setPaused(false)
    setReplayToken((t) => t + 1)
  }

  const availablePropNames = useMemo(() => Array.from(basePropMap.keys()), [basePropMap])
  const activePropName = useMemo<TunablePropName | null>(() => {
    if (selectedPropOverride && basePropMap.has(selectedPropOverride)) {
      return selectedPropOverride
    }
    if (basePropMap.has('Shield_LeftHand')) {
      return 'Shield_LeftHand'
    }
    return availablePropNames[0] ?? null
  }, [availablePropNames, basePropMap, selectedPropOverride])

  const activeModelId = selectedEntry?.id ?? ''
  const activeModelDeltas = useMemo(
    () => (activeModelId ? (propDeltasByModel[activeModelId] ?? {}) : {}),
    [activeModelId, propDeltasByModel],
  )
  const activeHandCurl = useMemo(
    () => (activeModelId ? (handCurlByModel[activeModelId] ?? baseHandCurl) : baseHandCurl),
    [activeModelId, handCurlByModel, baseHandCurl],
  )
  const canShowTuner = availablePropNames.length > 0 || hasHandSide.left || hasHandSide.right

  const handlePropDeltaChange = (next: PropTransformDelta) => {
    if (!activeModelId || !activePropName) return
    setPropDeltasByModel((prev) => ({
      ...prev,
      [activeModelId]: {
        ...(prev[activeModelId] ?? {}),
        [activePropName]: next,
      },
    }))
  }

  const handleHandCurlChange = (next: HandCurlState) => {
    if (!activeModelId) return
    setHandCurlByModel((prev) => ({
      ...prev,
      [activeModelId]: next,
    }))
  }

  const handleResetTuner = () => {
    if (!activeModelId) return
    if (activePropName) {
      setPropDeltasByModel((prev) => ({
        ...prev,
        [activeModelId]: {
          ...(prev[activeModelId] ?? {}),
          [activePropName]: DEFAULT_PROP_DELTA,
        },
      }))
    }
    setHandCurlByModel((prev) => ({
      ...prev,
      [activeModelId]: baseHandCurl,
    }))
  }

  const isTransparentCheckers = bg === 'transparent'
  const availableClipSet = useMemo(() => new Set(availableClips), [availableClips])

  return (
    <div
      style={{
        position: 'relative',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        fontFamily: "'Be Vietnam Pro', system-ui, -apple-system, sans-serif",
        background: isTransparentCheckers
          ? 'repeating-conic-gradient(#e8ecf2 0% 25%, #f7f9fc 0% 50%) 50% / 20px 20px'
          : bg === 'dark'
            ? '#13161f'
            : '#ffffff',
        color: bg === 'dark' ? '#f3f5fa' : '#1b202b',
      }}
    >
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{
          position: [
            DEFAULT_CAMERA_POS[0],
            DEFAULT_CAMERA_POS[1] + 0.15,
            DEFAULT_CAMERA_POS[2] + 0.45,
          ],
          fov: 35,
          near: 0.05,
          far: 40,
        }}
        gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
      >
        <StudioEnvironment />
        <StudioLights bg={bg} />

        <Suspense fallback={null}>
          {glbUrl ? (
            <PackedGlbCharacter
              key={glbUrl}
              glbUrl={glbUrl}
              clip={clip}
              lod={lod}
              replayToken={replayToken}
              paused={paused}
              wireframe={wireframe}
              showSkeleton={skeleton}
              propDeltas={activeModelDeltas}
              activeTunedProp={tunerOpen ? activePropName : null}
              showPropAxes={tunerOpen && showPropAxes}
              handCurl={activeHandCurl}
              onStatsReady={handleStatsReady}
              onLodStatsReady={handleLodStatsReady}
              onClipListReady={handleClipListReady}
              onBasePropsReady={handleBasePropsReady}
              onHandCurlBaseReady={handleHandCurlBaseReady}
            />
          ) : null}
        </Suspense>

        {bg !== 'transparent' ? (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]} receiveShadow>
            <circleGeometry args={[3.2, 64]} />
            <shadowMaterial transparent opacity={0.14} />
          </mesh>
        ) : null}

        <OrbitControls
          ref={controlsRef}
          makeDefault
          target={[DEFAULT_CAMERA_TARGET[0], DEFAULT_CAMERA_TARGET[1], DEFAULT_CAMERA_TARGET[2]]}
          enableRotate
          enableZoom
          zoomSpeed={0.95}
          minDistance={1.15}
          maxDistance={9.0}
          enablePan
          enableDamping
          dampingFactor={0.07}
          autoRotate={autoRotate}
          autoRotateSpeed={1.6}
        />
      </Canvas>

      {/* Top Model Dropdown & Camera Controls */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          right: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 10px',
              borderRadius: '10px',
              background: 'rgba(20, 24, 34, 0.88)',
              color: '#f4f7fb',
              backdropFilter: 'blur(8px)',
              pointerEvents: 'auto',
              fontSize: '12px',
            }}
          >
            <strong style={{ color: '#f3be4e' }}>NgoaLongWeb3D Assets</strong>
            <label
              htmlFor="asset-model-select"
              style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#cfd9eb' }}
            >
              <span>Model:</span>
              <select
                id="asset-model-select"
                value={selectedEntry?.id ?? ''}
                disabled={!manifest || manifest.length === 0}
                onChange={(e) => handleSelectModel(e.target.value)}
                style={{
                  border: '1px solid rgba(255,255,255,0.24)',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  background: '#1b2232',
                  color: '#eef2f9',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {manifest === null ? (
                  <option value="">Loading manifest...</option>
                ) : manifest.length === 0 ? (
                  <option value="">No models packed yet</option>
                ) : (
                  manifest.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.id} · {entry.nameVi} ({entry.nameEn})
                    </option>
                  ))
                )}
              </select>
            </label>
            {selectedEntry ? (
              <span
                style={{
                  padding: '3px 8px',
                  borderRadius: '5px',
                  background: 'rgba(94, 232, 152, 0.14)',
                  color: '#5ee898',
                  fontSize: '11px',
                  fontWeight: 600,
                }}
              >
                {selectedEntry.titleVi} · {selectedEntry.titleEn}
              </span>
            ) : null}
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px',
              padding: '8px 10px',
              borderRadius: '10px',
              background: 'rgba(20, 24, 34, 0.88)',
              color: '#f4f7fb',
              backdropFilter: 'blur(8px)',
              pointerEvents: 'auto',
              fontSize: '12px',
            }}
          >
            <button
              type="button"
              onClick={() => setAutoRotate((r) => !r)}
              style={{
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '6px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 600,
                background: autoRotate ? '#d98c24' : 'rgba(255,255,255,0.08)',
                color: autoRotate ? '#13161f' : '#eef2f9',
              }}
            >
              Auto-Rotate: {autoRotate ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => zoomOrbitCamera(controlsRef.current, 0.8)}
              style={{
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '6px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 600,
                background: 'rgba(255,255,255,0.08)',
                color: '#eef2f9',
              }}
            >
              Zoom +
            </button>
            <button
              type="button"
              onClick={() => zoomOrbitCamera(controlsRef.current, 1.25)}
              style={{
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '6px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 600,
                background: 'rgba(255,255,255,0.08)',
                color: '#eef2f9',
              }}
            >
              Zoom −
            </button>
            <button
              type="button"
              onClick={() => resetOrbitCamera(controlsRef.current)}
              style={{
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '6px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 600,
                background: 'rgba(255,255,255,0.08)',
                color: '#eef2f9',
              }}
            >
              Reset View
            </button>
            <button
              type="button"
              onClick={() => setWireframe((w) => !w)}
              style={{
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '6px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 600,
                background: wireframe ? '#ff6ec7' : 'rgba(255,255,255,0.08)',
                color: wireframe ? '#210718' : '#eef2f9',
              }}
            >
              Wireframe
            </button>
            <button
              type="button"
              onClick={() =>
                setBg((prev) =>
                  prev === 'light' ? 'dark' : prev === 'dark' ? 'transparent' : 'light',
                )
              }
              style={{
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '6px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontSize: '12px',
                background: 'rgba(255,255,255,0.08)',
                color: '#eef2f9',
              }}
            >
              BG: {bg}
            </button>
            {selectedEntry ? (
              <button
                type="button"
                aria-pressed={animPanelOpen}
                onClick={() => setAnimPanelOpen((open) => !open)}
                style={{
                  border: '1px solid rgba(255,255,255,0.18)',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: 600,
                  background: animPanelOpen ? '#5ee898' : 'rgba(255,255,255,0.08)',
                  color: animPanelOpen ? '#0b1811' : '#eef2f9',
                }}
              >
                Animations
              </button>
            ) : null}
            {canShowTuner ? (
              <button
                type="button"
                onClick={() => setTunerOpen((open) => !open)}
                style={{
                  border: '1px solid rgba(255,255,255,0.18)',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: 600,
                  background: tunerOpen ? '#f3be4e' : 'rgba(255,255,255,0.08)',
                  color: tunerOpen ? '#1b1407' : '#eef2f9',
                }}
              >
                Prop Tuner
              </button>
            ) : null}
          </div>
        </div>

        {/* Left LOD + 6-Category Animation Panel */}
        {selectedEntry && animPanelOpen ? (
          <div
            style={{
              width: 266,
              padding: '10px 12px',
              borderRadius: '10px',
              background: 'rgba(20, 24, 34, 0.88)',
              color: '#f4f7fb',
              backdropFilter: 'blur(8px)',
              pointerEvents: 'auto',
              fontSize: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ color: '#5ee898' }}>
                Packed GLB ({availableClips.length || selectedEntry.clips.length} clips)
              </strong>
              <span style={{ fontSize: '10px', color: '#9fb0cc' }}>
                {(selectedEntry.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB ·{' '}
                {selectedEntry.boneCount} bones
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                paddingBottom: '6px',
                borderBottom: '1px solid rgba(255,255,255,0.12)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span style={{ color: '#f3be4e', fontWeight: 600, fontSize: '11px' }}>
                  LOD Level
                </span>
                <span style={{ color: '#9fb0cc', fontSize: '10px' }}>{LOD_TIER_LABELS[lod]}</span>
              </div>
              <div style={{ display: 'flex', gap: '4px' }}>
                {LOD_TIERS.map((tier) => {
                  const active = lod === tier.id
                  const tierStats = lodStatsMap?.[tier.id]
                  const tris =
                    tierStats?.triangleCount || selectedEntry.lods[tier.id]?.triangles || 0
                  const triBadge =
                    tris > 0 ? `${(tris / 1000).toFixed(tris >= 10000 ? 0 : 1)}k` : null
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => setLod(tier.id)}
                      style={{
                        flex: 1,
                        border: '1px solid rgba(255,255,255,0.18)',
                        borderRadius: '5px',
                        padding: '4px 6px',
                        cursor: 'pointer',
                        fontSize: '11px',
                        fontWeight: 700,
                        background: active ? '#f3be4e' : 'rgba(255,255,255,0.08)',
                        color: active ? '#1b1407' : '#eef2f9',
                      }}
                    >
                      {triBadge ? `${tier.label} ${triBadge}` : tier.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {ANIM_CATEGORY_ROWS.map((row) => {
              const items = ASSET_CLIP_CATALOG.filter((c) => c.category === row.category)
              return (
                <div
                  key={row.category}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                  }}
                >
                  <span style={{ color: '#dbe4f3', fontWeight: 500 }}>{row.title}</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    {items.map((item) => {
                      const active = clip === item.id
                      const present = availableClipSet.size === 0 || availableClipSet.has(item.id)
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!present}
                          title={item.id}
                          onClick={() => selectClip(item.id)}
                          style={{
                            minWidth: 28,
                            border: '1px solid rgba(255,255,255,0.18)',
                            borderRadius: '5px',
                            padding: '3px 7px',
                            cursor: present ? 'pointer' : 'not-allowed',
                            opacity: present ? 1 : 0.4,
                            fontSize: '11px',
                            fontWeight: 700,
                            background: active ? '#5ee898' : 'rgba(255,255,255,0.08)',
                            color: active ? '#0b1811' : '#eef2f9',
                          }}
                        >
                          {item.shortLabel}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}

            <div
              style={{
                display: 'flex',
                gap: '4px',
                paddingTop: '4px',
                borderTop: '1px solid rgba(255,255,255,0.12)',
              }}
            >
              <button
                type="button"
                onClick={() => selectClip('t-pose')}
                style={{
                  flex: 1,
                  border: '1px solid rgba(255,255,255,0.18)',
                  borderRadius: '5px',
                  padding: '4px 6px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 600,
                  background: clip === 't-pose' ? '#5ee898' : 'rgba(255,255,255,0.08)',
                  color: clip === 't-pose' ? '#0b1811' : '#eef2f9',
                }}
              >
                T-Pose
              </button>
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                style={{
                  flex: 1,
                  border: '1px solid rgba(255,255,255,0.18)',
                  borderRadius: '5px',
                  padding: '4px 6px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 600,
                  background: 'rgba(255,255,255,0.08)',
                  color: '#eef2f9',
                }}
              >
                {paused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPaused(false)
                  setReplayToken((t) => t + 1)
                }}
                style={{
                  flex: 1,
                  border: '1px solid rgba(255,255,255,0.18)',
                  borderRadius: '5px',
                  padding: '4px 6px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 600,
                  background: 'rgba(255,255,255,0.08)',
                  color: '#eef2f9',
                }}
              >
                Replay
              </button>
              <button
                type="button"
                onClick={() => setSkeleton((s) => !s)}
                style={{
                  flex: 1,
                  border: '1px solid rgba(255,255,255,0.18)',
                  borderRadius: '5px',
                  padding: '4px 6px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 600,
                  background: skeleton ? '#00e5ff' : 'rgba(255,255,255,0.08)',
                  color: skeleton ? '#071c22' : '#eef2f9',
                }}
              >
                Skeleton
              </button>
            </div>
          </div>
        ) : manifest !== null ? (
          <div
            style={{
              width: 320,
              padding: '12px 14px',
              borderRadius: '10px',
              background: 'rgba(20, 24, 34, 0.88)',
              color: '#f4f7fb',
              pointerEvents: 'auto',
              fontSize: '12px',
            }}
          >
            <strong style={{ color: '#f3be4e' }}>
              {manifestError ? 'Manifest Error' : 'Asset Catalog Empty'}
            </strong>
            <p style={{ margin: '6px 0 0', color: '#cfd9eb', lineHeight: 1.45 }}>
              {manifestError
                ? manifestError
                : 'No packed GLB models are registered yet. Run pnpm pack:model in a feature branch to add your first troop asset.'}
            </p>
          </div>
        ) : null}
      </div>

      {/* Right Prop Tuner Panel */}
      {tunerOpen && selectedEntry && canShowTuner ? (
        <PropTunerPanel
          modelId={selectedEntry.id}
          propNames={availablePropNames}
          activePropName={activePropName}
          basePropMap={basePropMap}
          allDeltas={activeModelDeltas}
          showAxes={showPropAxes}
          handCurl={activeHandCurl}
          baseHandCurl={baseHandCurl}
          hasHandSide={hasHandSide}
          onSelectProp={(name) => setSelectedPropOverride(name)}
          onChangeDelta={handlePropDeltaChange}
          onChangeHandCurl={handleHandCurlChange}
          onReset={handleResetTuner}
          onToggleAxes={() => setShowPropAxes((v) => !v)}
          onClose={() => setTunerOpen(false)}
        />
      ) : null}

      {/* Bottom Live Telemetry Bar */}
      <div
        style={{
          position: 'absolute',
          left: 12,
          right: 12,
          bottom: 12,
          display: 'flex',
          flexWrap: 'wrap',
          gap: '8px',
          alignItems: 'center',
          justifyContent: 'space-between',
          pointerEvents: 'none',
        }}
      >
        {selectedEntry ? (
          <div
            style={{
              padding: '6px 10px',
              borderRadius: '8px',
              background: 'rgba(20, 24, 34, 0.86)',
              color: '#d9e2f2',
              fontSize: '11px',
            }}
          >
            <strong style={{ color: '#5ee898' }}>
              {selectedEntry.id} · {selectedEntry.nameVi} ({selectedEntry.nameEn})
            </strong>{' '}
            · {(selectedEntry.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB · {LOD_TIER_LABELS[lod]}{' '}
            · {clip === 't-pose' ? 'T-Pose (Bind)' : clip}
            {activeStats
              ? ` · ${activeStats.meshCount} mesh · ${activeStats.vertexCount.toLocaleString()} verts · ${activeStats.triangleCount.toLocaleString()} tris · ${activeStats.jointCount} Mixamo bones`
              : ' · Loading Packed GLB...'}
          </div>
        ) : (
          <div />
        )}
        <div
          style={{
            padding: '6px 10px',
            borderRadius: '8px',
            background: 'rgba(20, 24, 34, 0.86)',
            color: '#d9e2f2',
            fontSize: '11px',
          }}
        >
          Drag: Orbit · Scroll or +/−: Zoom · Right-drag: Pan
        </div>
      </div>
    </div>
  )
}
