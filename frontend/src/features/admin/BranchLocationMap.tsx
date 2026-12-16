import { useEffect, useRef } from "react";
import L, { type LatLngExpression } from "leaflet";
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";

const defaultCenter: LatLngExpression = [23.6345, -102.5528];
const branchMarkerIcon = L.divIcon({
  className: "branch-location-marker",
  html: "<span></span>",
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

function MapController({
  latitude,
  longitude,
  hasLocation,
}: {
  latitude: number | "";
  longitude: number | "";
  hasLocation: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    const center: LatLngExpression = hasLocation
      ? [Number(latitude), Number(longitude)]
      : defaultCenter;
    map.setView(center, hasLocation ? Math.max(map.getZoom(), 18) : 5);
  }, [hasLocation, latitude, longitude, map]);

  return null;
}

function MapLocationPicker({ onSelect }: { onSelect: (latitude: number, longitude: number) => void }) {
  useMapEvents({
    click(event) {
      onSelect(event.latlng.lat, event.latlng.lng);
    },
  });
  return null;
}

export function BranchLocationMap({
  latitude,
  longitude,
  radiusMeters,
  onSelect,
}: {
  latitude: number | "";
  longitude: number | "";
  radiusMeters: number;
  onSelect: (latitude: number, longitude: number) => void;
}) {
  const hasLocation = latitude !== "" && longitude !== "";
  const center: LatLngExpression = hasLocation
    ? [Number(latitude), Number(longitude)]
    : defaultCenter;
  const markerRef = useRef<L.Marker>(null);

  return (
    <div className="branch-location-map overflow-hidden rounded-xl border border-slate-700">
      <MapContainer center={center} zoom={hasLocation ? 18 : 5} maxZoom={19} scrollWheelZoom className="h-72 w-full">
        <MapController latitude={latitude} longitude={longitude} hasLocation={hasLocation} />
        <MapLocationPicker onSelect={onSelect} />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
          referrerPolicy="strict-origin-when-cross-origin"
        />
        {hasLocation && <>
          <Circle
            center={center}
            radius={radiusMeters}
            pathOptions={{ color: "#10b981", fillColor: "#10b981", fillOpacity: 0.15 }}
          />
          <Marker
            ref={markerRef}
            position={center}
            icon={branchMarkerIcon}
            draggable
            eventHandlers={{
              dragend() {
                const marker = markerRef.current;
                if (!marker) return;
                const point = marker.getLatLng();
                onSelect(point.lat, point.lng);
              },
            }}
          />
        </>}
      </MapContainer>
    </div>
  );
}
