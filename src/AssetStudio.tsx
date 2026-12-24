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
import { PackedGlbBuilding } from './PackedGlbBuilding.tsx'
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
  formatFileSize,
  resolveBuildingTierGlbUrl,
  resolveModelGlbUrl,
  type AssetAnimCategory,
  type AssetCategory,
  type AssetClipId,
  type AssetManifestEntry,
  type BuildingManifestEntry,
  type EnvironmentManifestEntry,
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
  categoryParam: AssetCategory | null
  modelId: string | null
  clip: AssetClipId
  lod: LodTier
  autoRotate: boolean
  wireframe: boolean
  skeleton: boolean
  showSnow: boolean
  showCourtyard: boolean
  bg: StudioBgMode
} {
  if (typeof window === 'undefined') {
    return {
      categoryParam: null,
      modelId: null,
      clip: 'Idle_1',
      lod: 'high',
      autoRotate: true,
      wireframe: false,
      skeleton: false,
      showSnow: true,
      showCourtyard: true,
      bg: 'light',
    }
  }
  const params = new URLSearchParams(window.location.search)
  const rawCat = params.get('category')
  const categoryParam: AssetCategory | null =
    rawCat === 'buildings' || rawCat === 'environment' || rawCat === 'characters' ? rawCat : null
  const rawClip = params.get('clip') as AssetClipId | null
  const clip: AssetClipId =
    rawClip && (rawClip === 't-pose' || rawClip in ASSET_CLIP_BY_ID) ? rawClip : 'Idle_1'
  const rawLod = params.get('lod')
  const lod: LodTier = rawLod === 'medium' || rawLod === 'low' ? rawLod : 'high'
  const rawBg = params.get('bg')
  const bg: StudioBgMode = rawBg === 'dark' || rawBg === 'transparent' ? rawBg : 'light'
  return {
    categoryParam,
    modelId: params.get('model'),
    clip,
    lod,
    autoRotate: params.get('autoRotate') !== '0',
    wireframe: params.get('wireframe') === '1',
    skeleton: params.get('skeleton') === '1',
    showSnow: params.get('snow') !== '0',
    showCourtyard: params.get('courtyard') !== '0',
    bg,
  }
}

export function AssetStudio() {
  const initial = useMemo(() => parseInitialQuery(), [])
  const controlsRef = useRef<ComponentRef<typeof OrbitControls> | null>(null)

  const [characterManifest, setCharacterManifest] = useState<AssetManifestEntry[] | null>(null)
  const [buildingManifest, setBuildingManifest] = useState<BuildingManifestEntry[] | null>(null)
  const [environmentManifest, setEnvironmentManifest] = useState<EnvironmentManifestEntry[] | null>(
    null,
  )
  const [manifestError, setManifestError] = useState<string | null>(null)
  const [category, setCategory] = useState<AssetCategory>(initial.categoryParam ?? 'characters')
  const [selectedModelId, setSelectedModelId] = useState<string>(initial.modelId ?? '')
  const [clip, setClip] = useState<AssetClipId>(initial.clip)
  const [lod, setLod] = useState<LodTier>(initial.lod)
  const [replayToken, setReplayToken] = useState<number>(0)
  const [paused, setPaused] = useState<boolean>(false)
  const [autoRotate, setAutoRotate] = useState<boolean>(initial.autoRotate)
  const [wireframe, setWireframe] = useState<boolean>(initial.wireframe)
  const [skeleton, setSkeleton] = useState<boolean>(initial.skeleton)
  const [showSnow, setShowSnow] = useState<boolean>(initial.showSnow)
  const [showCourtyard, setShowCourtyard] = useState<boolean>(initial.showCourtyard)
  const [bg, setBg] = useState<StudioBgMode>(initial.bg)

  const [activeStats, setActiveStats] = useState<MeshStats | null>(null)
  const [lodStatsMap, setLodStatsMap] = useState<Readonly<Record<LodTier, MeshStats>> | null>(null)
  const [availableClips, setAvailableClips] = useState<readonly string[]>([])
  const [basePropMap, setBasePropMap] = useState<ReadonlyMap<TunablePropName, PropBaseTransform>>(
    () => new Map(),
  )
  const [panelOpen, setPanelOpen] = useState<boolean>(true)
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

    const fetchCharacters = fetch(`${base}models/characters/manifest.json`).then((res) => {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} loading models/characters/manifest.json`)
      }
      return res.json() as Promise<AssetManifestEntry[]>
    })
    const fetchBuildings = fetch(`${base}models/buildings/manifest.json`).then((res) =>
      res.ok ? (res.json() as Promise<BuildingManifestEntry[]>) : [],
    )
    const fetchEnvironment = fetch(`${base}models/environment/manifest.json`).then((res) =>
      res.ok ? (res.json() as Promise<EnvironmentManifestEntry[]>) : [],
    )

    Promise.all([fetchCharacters, fetchBuildings, fetchEnvironment])
      .then(([characters, buildings, environment]) => {
        if (cancelled) return
        setCharacterManifest(characters)
        setBuildingManifest(buildings)
        setEnvironmentManifest(environment)

        const requestedId = initial.modelId
        if (initial.categoryParam === 'environment') {
          setCategory('environment')
          setSelectedModelId((prev) =>
            environment.some((e) => e.id === prev) ? prev : (environment[0]?.id ?? ''),
          )
        } else if (initial.categoryParam === 'buildings') {
          setCategory('buildings')
          setSelectedModelId((prev) =>
            buildings.some((e) => e.id === prev) ? prev : (buildings[0]?.id ?? ''),
          )
        } else if (requestedId && environment.some((e) => e.id === requestedId)) {
          setCategory('environment')
          setSelectedModelId(requestedId)
        } else if (requestedId && buildings.some((e) => e.id === requestedId)) {
          setCategory('buildings')
          setSelectedModelId(requestedId)
        } else if (characters.length > 0) {
          setCategory('characters')
          setSelectedModelId((prev) =>
            characters.some((e) => e.id === prev) ? prev : characters[0].id,
          )
        } else if (buildings.length > 0) {
          setCategory('buildings')
          setSelectedModelId(buildings[0].id)
        } else if (environment.length > 0) {
          setCategory('environment')
          setSelectedModelId(environment[0].id)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setManifestError(err instanceof Error ? err.message : String(err))
          setCharacterManifest([])
          setBuildingManifest([])
          setEnvironmentManifest([])
        }
      })

    return () => {
      cancelled = true
    }
  }, [initial.categoryParam, initial.modelId])

  const manifestsLoaded =
    characterManifest !== null && buildingManifest !== null && environmentManifest !== null

  const selectedCharacter = useMemo(
    () =>
      category === 'characters'
        ? (characterManifest?.find((e) => e.id === selectedModelId) ??
          characterManifest?.[0] ??
          null)
        : null,
    [category, characterManifest, selectedModelId],
  )

  const selectedTieredAsset = useMemo(
    () =>
      category === 'buildings'
        ? (buildingManifest?.find((e) => e.id === selectedModelId) ?? buildingManifest?.[0] ?? null)
        : category === 'environment'
          ? (environmentManifest?.find((e) => e.id === selectedModelId) ??
            environmentManifest?.[0] ??
            null)
          : null,
    [category, buildingManifest, environmentManifest, selectedModelId],
  )

  const isTieredCategory = category === 'buildings' || category === 'environment'
  const activeEntry = isTieredCategory ? selectedTieredAsset : selectedCharacter

  const glbUrl = useMemo(() => {
    if (isTieredCategory) {
      return selectedTieredAsset ? resolveBuildingTierGlbUrl(selectedTieredAsset, lod) : null
    }
    return selectedCharacter ? resolveModelGlbUrl(selectedCharacter) : null
  }, [isTieredCategory, selectedTieredAsset, selectedCharacter, lod])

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

  const syncUrlParams = (nextCategory: AssetCategory, nextId: string) => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    url.searchParams.set('category', nextCategory)
    if (nextId) {
      url.searchParams.set('model', nextId)
    } else {
      url.searchParams.delete('model')
    }
    window.history.replaceState(null, '', url)
  }

  const handleSelectCategory = (nextCategory: AssetCategory) => {
    if (nextCategory === category) return
    setCategory(nextCategory)
    setActiveStats(null)
    setLodStatsMap(null)
    setBasePropMap(new Map())
    setSelectedPropOverride(null)
    setBaseHandCurl(DEFAULT_HAND_CURL)
    setHasHandSide({ left: false, right: false })
    setPanelOpen(true)
    const nextList =
      nextCategory === 'environment'
        ? (environmentManifest ?? [])
        : nextCategory === 'buildings'
          ? (buildingManifest ?? [])
          : (characterManifest ?? [])
    const nextId = nextList[0]?.id ?? ''
    setSelectedModelId(nextId)
    syncUrlParams(nextCategory, nextId)
  }

  const handleSelectModel = (id: string) => {
    setSelectedModelId(id)
    setActiveStats(null)
    setLodStatsMap(null)
    setBasePropMap(new Map())
    setSelectedPropOverride(null)
    setBaseHandCurl(DEFAULT_HAND_CURL)
    setHasHandSide({ left: false, right: false })
    if (category === 'characters') {
      setClip('Idle_1')
      setPaused(false)
      setReplayToken((t) => t + 1)
    }
    syncUrlParams(category, id)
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

  const activeModelId = activeEntry?.id ?? ''
  const activeModelDeltas = useMemo(
    () => (activeModelId ? (propDeltasByModel[activeModelId] ?? {}) : {}),
    [activeModelId, propDeltasByModel],
  )
  const activeHandCurl = useMemo(
    () => (activeModelId ? (handCurlByModel[activeModelId] ?? baseHandCurl) : baseHandCurl),
    [activeModelId, handCurlByModel, baseHandCurl],
  )
  const canShowTuner =
    category === 'characters' &&
    (availablePropNames.length > 0 || hasHandSide.left || hasHandSide.right)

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
  const currentList =
    category === 'environment'
      ? (environmentManifest ?? [])
      : category === 'buildings'
        ? (buildingManifest ?? [])
        : (characterManifest ?? [])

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
          {glbUrl && category === 'characters' ? (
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
          ) : glbUrl && isTieredCategory ? (
            <PackedGlbBuilding
              key={glbUrl}
              glbUrl={glbUrl}
              lod={lod}
              showSnow={showSnow}
              showCourtyard={showCourtyard}
              wireframe={wireframe}
              onStatsReady={handleStatsReady}
              onLodStatsReady={handleLodStatsReady}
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

      {/* Top Category Switcher, Model Dropdown & Camera Controls */}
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
            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                type="button"
                aria-pressed={category === 'characters'}
                onClick={() => handleSelectCategory('characters')}
                style={{
                  border: '1px solid rgba(255,255,255,0.2)',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: category === 'characters' ? '#5ee898' : 'rgba(255,255,255,0.08)',
                  color: category === 'characters' ? '#0b1811' : '#eef2f9',
                }}
              >
                Characters ({characterManifest?.length ?? 0})
              </button>
              <button
                type="button"
                aria-pressed={category === 'buildings'}
                onClick={() => handleSelectCategory('buildings')}
                style={{
                  border: '1px solid rgba(255,255,255,0.2)',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: category === 'buildings' ? '#5ee898' : 'rgba(255,255,255,0.08)',
                  color: category === 'buildings' ? '#0b1811' : '#eef2f9',
                }}
              >
                Buildings ({buildingManifest?.length ?? 0})
              </button>
              <button
                type="button"
                aria-pressed={category === 'environment'}
                onClick={() => handleSelectCategory('environment')}
                style={{
                  border: '1px solid rgba(255,255,255,0.2)',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: category === 'environment' ? '#5ee898' : 'rgba(255,255,255,0.08)',
                  color: category === 'environment' ? '#0b1811' : '#eef2f9',
                }}
              >
                Environment ({environmentManifest?.length ?? 0})
              </button>
            </div>
            <label
              htmlFor="asset-model-select"
              style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#cfd9eb' }}
            >
              <span>Model:</span>
              <select
                id="asset-model-select"
                value={activeEntry?.id ?? ''}
                disabled={!manifestsLoaded || currentList.length === 0}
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
                {!manifestsLoaded ? (
                  <option value="">Loading manifest...</option>
                ) : currentList.length === 0 ? (
                  <option value="">No {category} packed yet</option>
                ) : (
                  currentList.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.id} · {entry.nameVi} ({entry.nameEn})
                    </option>
                  ))
                )}
              </select>
            </label>
            {activeEntry ? (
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
                {activeEntry.titleVi} · {activeEntry.titleEn}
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
            {activeEntry ? (
              <button
                type="button"
                aria-pressed={panelOpen}
                onClick={() => setPanelOpen((open) => !open)}
                style={{
                  border: '1px solid rgba(255,255,255,0.18)',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: 600,
                  background: panelOpen ? '#5ee898' : 'rgba(255,255,255,0.08)',
                  color: panelOpen ? '#0b1811' : '#eef2f9',
                }}
              >
                {isTieredCategory ? 'Inspector' : 'Animations'}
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

        {/* Left Character Panel */}
        {selectedCharacter && panelOpen ? (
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
                Packed GLB ({availableClips.length || selectedCharacter.clips.length} clips)
              </strong>
              <span style={{ fontSize: '10px', color: '#9fb0cc' }}>
                {(selectedCharacter.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB ·{' '}
                {selectedCharacter.boneCount} bones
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
                    tierStats?.triangleCount || selectedCharacter.lods[tier.id]?.triangles || 0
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
        ) : null}

        {/* Left Building / Environment Inspector Panel */}
        {selectedTieredAsset && panelOpen ? (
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
                {category === 'environment'
                  ? 'Environment Kit GLB (Meshopt)'
                  : 'Building GLB (Meshopt)'}
              </strong>
              <span style={{ fontSize: '10px', color: '#9fb0cc' }}>
                {formatFileSize(selectedTieredAsset.lods[lod].fileSizeBytes)} ·{' '}
                {selectedTieredAsset.footprint[0]}×{selectedTieredAsset.footprint[1]}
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
                    tierStats?.triangleCount || selectedTieredAsset.lods[tier.id]?.triangles || 0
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

            {selectedTieredAsset.hasSnow || selectedTieredAsset.hasCourtyard ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ color: '#f3be4e', fontWeight: 600, fontSize: '11px' }}>
                  Modular Layers
                </span>
                {selectedTieredAsset.hasSnow ? (
                  <button
                    type="button"
                    aria-pressed={showSnow}
                    onClick={() => setShowSnow((v) => !v)}
                    style={{
                      border: '1px solid rgba(255,255,255,0.18)',
                      borderRadius: '6px',
                      padding: '6px 8px',
                      cursor: 'pointer',
                      fontSize: '11px',
                      fontWeight: 700,
                      textAlign: 'left',
                      display: 'flex',
                      justifyContent: 'space-between',
                      background: showSnow ? '#7dd3fc' : 'rgba(255,255,255,0.08)',
                      color: showSnow ? '#082f49' : '#eef2f9',
                    }}
                  >
                    <span>Winter Snow</span>
                    <span>{showSnow ? 'ON' : 'OFF'}</span>
                  </button>
                ) : null}
                {selectedTieredAsset.hasCourtyard ? (
                  <button
                    type="button"
                    aria-pressed={showCourtyard}
                    onClick={() => setShowCourtyard((v) => !v)}
                    style={{
                      border: '1px solid rgba(255,255,255,0.18)',
                      borderRadius: '6px',
                      padding: '6px 8px',
                      cursor: 'pointer',
                      fontSize: '11px',
                      fontWeight: 700,
                      textAlign: 'left',
                      display: 'flex',
                      justifyContent: 'space-between',
                      background: showCourtyard ? '#5ee898' : 'rgba(255,255,255,0.08)',
                      color: showCourtyard ? '#0b1811' : '#eef2f9',
                    }}
                  >
                    <span>Outer Courtyard</span>
                    <span>{showCourtyard ? 'ON' : 'OFF'}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Empty / Error State (only when no entry is selected) */}
        {!activeEntry && manifestsLoaded ? (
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
                : category === 'environment'
                  ? 'No packed environment kit GLBs are registered yet. Run pnpm pack:environment in a feature branch to add your first environment kit.'
                  : category === 'buildings'
                    ? 'No packed building GLBs are registered yet. Run pnpm pack:building in a feature branch to add your first building asset.'
                    : 'No packed character GLBs are registered yet. Run pnpm pack:model in a feature branch to add your first troop asset.'}
            </p>
          </div>
        ) : null}
      </div>

      {/* Right Prop Tuner Panel (characters only) */}
      {tunerOpen && selectedCharacter && canShowTuner ? (
        <PropTunerPanel
          modelId={selectedCharacter.id}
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
        {selectedCharacter ? (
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
              {selectedCharacter.id} · {selectedCharacter.nameVi} ({selectedCharacter.nameEn})
            </strong>{' '}
            · {(selectedCharacter.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB ·{' '}
            {LOD_TIER_LABELS[lod]} · {clip === 't-pose' ? 'T-Pose (Bind)' : clip}
            {activeStats
              ? ` · ${activeStats.meshCount} mesh · ${activeStats.vertexCount.toLocaleString()} verts · ${activeStats.triangleCount.toLocaleString()} tris · ${activeStats.jointCount} Mixamo bones`
              : ' · Loading Packed GLB...'}
          </div>
        ) : selectedTieredAsset ? (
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
              {selectedTieredAsset.id} · {selectedTieredAsset.nameVi} ({selectedTieredAsset.nameEn})
            </strong>{' '}
            · {formatFileSize(selectedTieredAsset.lods[lod].fileSizeBytes)} · {LOD_TIER_LABELS[lod]}
            {selectedTieredAsset.hasSnow ? ` · Snow: ${showSnow ? 'ON' : 'OFF'}` : ''}
            {selectedTieredAsset.hasCourtyard
              ? ` · Courtyard: ${showCourtyard ? 'ON' : 'OFF'}`
              : ''}
            {activeStats
              ? ` · ${activeStats.meshCount} mesh · ${activeStats.vertexCount.toLocaleString()} verts · ${activeStats.triangleCount.toLocaleString()} tris`
              : ` · Loading ${category === 'environment' ? 'Environment' : 'Building'} GLB...`}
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
