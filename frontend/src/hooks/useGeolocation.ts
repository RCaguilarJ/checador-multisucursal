import { useCallback, useEffect, useState } from "react";

export type GeoStatus = "idle" | "locating" | "ready" | "error";

export interface GeoPositionData {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  timestamp: number;
}

export interface UseGeolocationReturn {
  status: GeoStatus;
  position: GeoPositionData | null;
  errorMessage: string | null;
  refreshLocation: () => Promise<GeoPositionData | null>;
}

export function useGeolocation(autoStart = true): UseGeolocationReturn {
  const [status, setStatus] = useState<GeoStatus>(autoStart ? "locating" : "idle");
  const [position, setPosition] = useState<GeoPositionData | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const refreshLocation = useCallback(async (): Promise<GeoPositionData | null> => {
    setErrorMessage(null);
    setStatus("locating");

    if (!navigator.geolocation) {
      setStatus("error");
      setErrorMessage("Este dispositivo o navegador no permite obtener la ubicación.");
      return null;
    }

    return new Promise<GeoPositionData | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const data: GeoPositionData = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyMeters: Math.round(pos.coords.accuracy),
            timestamp: pos.timestamp,
          };
          setPosition(data);
          setStatus("ready");
          setErrorMessage(null);
          resolve(data);
        },
        (err) => {
          setStatus("error");

          if (err.code === err.PERMISSION_DENIED) {
            setErrorMessage(
              "Se ha denegado el permiso de ubicación. Actívalo en el navegador."
            );
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            setErrorMessage("La señal de ubicación no está disponible en este momento.");
          } else if (err.code === err.TIMEOUT) {
            setErrorMessage("Se ha agotado el tiempo de espera para obtener la ubicación.");
          } else {
            setErrorMessage("No se ha podido obtener tu ubicación actual.");
          }

          resolve(null);
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        }
      );
    });
  }, []);

  useEffect(() => {
    if (autoStart) {
      void refreshLocation();
    }
  }, [autoStart, refreshLocation]);

  return {
    status,
    position,
    errorMessage,
    refreshLocation,
  };
}
