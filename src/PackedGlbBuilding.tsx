import { useGLTF } from '@react-three/drei'
import { useEffect, useMemo } from 'react'
import {
  applyBuildingVisibility,
  applyWireframeToGroup,
  collectLodStats,
  disposeClonedGroup,
  prepareLoadedGlbScene,
  type LodTier,
  type MeshStats,
} from './assetCatalog.ts'

export type PackedGlbBuildingProps = {
  glbUrl: string
  lod: LodTier
  showSnow: boolean
  showCourtyard: boolean
  wireframe?: boolean
  onStatsReady?: (stats: MeshStats) => void
  onLodStatsReady?: (statsByLod: Readonly<Record<LodTier, MeshStats>>) => void
}

export function PackedGlbBuilding({
  glbUrl,
  lod,
  showSnow,
  showCourtyard,
  wireframe = false,
  onStatsReady,
  onLodStatsReady,
}: PackedGlbBuildingProps) {
  // Enable Meshopt decoding (EXT_meshopt_compression) via drei's built-in flag.
  const packedGltf = useGLTF(glbUrl, false, true)

  const prepared = useMemo(
    () => prepareLoadedGlbScene(packedGltf.scene, 2.7, 'building'),
    [packedGltf.scene],
  )

  const lodStatsMap = useMemo(() => collectLodStats(prepared.clonedRoot), [prepared.clonedRoot])

  useEffect(() => {
    onLodStatsReady?.(lodStatsMap)
  }, [lodStatsMap, onLodStatsReady])

  useEffect(() => {
    const activeStats = applyBuildingVisibility(prepared.clonedRoot, lod, {
      showSnow,
      showCourtyard,
    })
    onStatsReady?.(activeStats)
  }, [lod, showSnow, showCourtyard, onStatsReady, prepared.clonedRoot])

  useEffect(() => {
    applyWireframeToGroup(prepared.scene, wireframe)
  }, [prepared.scene, wireframe])

  useEffect(() => {
    return () => {
      disposeClonedGroup(prepared.scene)
    }
  }, [prepared.scene])

  return <primitive object={prepared.scene} />
}
