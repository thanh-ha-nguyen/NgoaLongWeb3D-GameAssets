import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import {
  ASSET_CLIP_BY_ID,
  advanceAnimationMixer,
  applyLodVisibility,
  applyWireframeToGroup,
  collectLodStats,
  createOverlaySkeletonHelper,
  disposeClonedGroup,
  prepareLoadedGlbScene,
  resetSkinnedPose,
  type AssetClipId,
  type LodTier,
  type MeshStats,
} from './assetCatalog.ts'
import {
  applyHandCurlRig,
  createHandCurlRig,
  disposeHandCurlRig,
  type HandCurlState,
  type HandSide,
} from './handCurlTuner.ts'
import {
  applyPropTransformDelta,
  collectBasePropTransforms,
  syncPropAxesHelper,
  type PropBaseTransform,
  type PropTransformDelta,
  type TunablePropName,
} from './propTuner.ts'

export interface PackedGlbCharacterProps {
  glbUrl: string
  clip: AssetClipId
  lod: LodTier
  replayToken?: number
  paused?: boolean
  wireframe?: boolean
  showSkeleton?: boolean
  propDeltas?: Readonly<Partial<Record<TunablePropName, PropTransformDelta>>>
  activeTunedProp?: TunablePropName | null
  showPropAxes?: boolean
  handCurl?: HandCurlState | null
  onStatsReady?: (stats: MeshStats) => void
  onLodStatsReady?: (statsByLod: Readonly<Record<LodTier, MeshStats>>) => void
  onClipListReady?: (clipNames: readonly string[]) => void
  onBasePropsReady?: (baseProps: ReadonlyMap<TunablePropName, PropBaseTransform>) => void
  onHandCurlBaseReady?: (
    baseCurl: HandCurlState,
    hasSide: Readonly<Record<HandSide, boolean>>,
  ) => void
}

export function PackedGlbCharacter({
  glbUrl,
  clip,
  lod,
  replayToken = 0,
  paused = false,
  wireframe = false,
  showSkeleton = false,
  propDeltas,
  activeTunedProp = null,
  showPropAxes = false,
  handCurl = null,
  onStatsReady,
  onLodStatsReady,
  onClipListReady,
  onBasePropsReady,
  onHandCurlBaseReady,
}: PackedGlbCharacterProps) {
  const packedGltf = useGLTF(glbUrl)

  const prepared = useMemo(() => prepareLoadedGlbScene(packedGltf.scene, 1.85), [packedGltf.scene])

  const lodStatsMap = useMemo(() => collectLodStats(prepared.clonedRoot), [prepared.clonedRoot])

  const basePropMap = useMemo(
    () => collectBasePropTransforms(prepared.clonedRoot),
    [prepared.clonedRoot],
  )

  const handCurlRig = useMemo(
    () =>
      createHandCurlRig(
        prepared.clonedRoot,
        packedGltf.userData as Record<string, unknown> | undefined,
      ),
    [prepared.clonedRoot, packedGltf.userData],
  )

  const clipByName = useMemo(() => {
    const map = new Map<string, THREE.AnimationClip>()
    for (const animClip of packedGltf.animations) {
      map.set(animClip.name, animClip)
    }
    return map
  }, [packedGltf.animations])

  const skeletonHelper = useMemo(
    () => (showSkeleton ? createOverlaySkeletonHelper(prepared.clonedRoot) : null),
    [prepared.clonedRoot, showSkeleton],
  )

  const mixerRef = useRef<THREE.AnimationMixer | null>(null)

  useEffect(() => {
    const mixer = new THREE.AnimationMixer(prepared.clonedRoot)
    mixerRef.current = mixer
    return () => {
      mixer.stopAllAction()
      mixer.uncacheRoot(prepared.clonedRoot)
      mixerRef.current = null
    }
  }, [prepared.clonedRoot])

  useEffect(() => {
    onLodStatsReady?.(lodStatsMap)
  }, [lodStatsMap, onLodStatsReady])

  useEffect(() => {
    onBasePropsReady?.(basePropMap)
  }, [basePropMap, onBasePropsReady])

  useEffect(() => {
    onHandCurlBaseReady?.(handCurlRig.baseCurl, handCurlRig.hasSide)
  }, [handCurlRig, onHandCurlBaseReady])

  useEffect(() => {
    applyHandCurlRig(handCurlRig, handCurl ?? handCurlRig.baseCurl)
  }, [handCurlRig, handCurl])

  useEffect(() => {
    return () => {
      disposeHandCurlRig(handCurlRig)
    }
  }, [handCurlRig])

  useEffect(() => {
    applyPropTransformDelta(prepared.clonedRoot, basePropMap, propDeltas ?? {})
  }, [prepared.clonedRoot, basePropMap, propDeltas])

  useEffect(() => {
    return syncPropAxesHelper(prepared.clonedRoot, activeTunedProp, showPropAxes)
  }, [prepared.clonedRoot, activeTunedProp, showPropAxes])

  useEffect(() => {
    onClipListReady?.(Array.from(clipByName.keys()))
  }, [clipByName, onClipListReady])

  useEffect(() => {
    const activeStats = applyLodVisibility(prepared.clonedRoot, lod)
    onStatsReady?.(activeStats)
  }, [lod, onStatsReady, prepared.clonedRoot])

  useEffect(() => {
    const mixer = mixerRef.current
    if (!mixer) return

    if (clip === 't-pose') {
      mixer.stopAllAction()
      resetSkinnedPose(prepared.clonedRoot)
      return
    }

    const meta = ASSET_CLIP_BY_ID[clip]
    const animClip = clipByName.get(meta.id) ?? null
    if (!animClip) return

    mixer.stopAllAction()
    const action = mixer.clipAction(animClip)
    action.reset()
    action.setEffectiveTimeScale(1)
    action.setEffectiveWeight(1)
    if (meta.loop) {
      action.setLoop(THREE.LoopRepeat, Infinity)
      action.clampWhenFinished = false
    } else {
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
    }
    action.fadeIn(0.15).play()
  }, [clip, clipByName, prepared.clonedRoot, replayToken])

  useEffect(() => {
    applyWireframeToGroup(prepared.scene, wireframe)
  }, [prepared.scene, wireframe])

  useEffect(() => {
    return () => {
      disposeClonedGroup(prepared.scene)
    }
  }, [prepared.scene])

  useEffect(() => {
    return () => {
      skeletonHelper?.dispose()
    }
  }, [skeletonHelper])

  useFrame((_, delta) => {
    if (!paused) {
      advanceAnimationMixer(mixerRef.current, delta)
    }
  })

  return (
    <group>
      <primitive object={prepared.scene} />
      {skeletonHelper ? <primitive object={skeletonHelper} /> : null}
    </group>
  )
}
