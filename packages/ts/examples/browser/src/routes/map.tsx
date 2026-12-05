import { MapView } from '@delali/narsil-example-shared/components/map/MapView'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/map')({ component: MapView })
