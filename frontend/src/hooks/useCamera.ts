import { useCallback, useEffect, useRef, useState } from "react";

export type CameraStatus = "idle" | "starting" | "ready" | "captured" | "error";

export interface UseCameraReturn {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  status: CameraStatus;
  errorMessage: string | null;
  photoPreviewUrl: string | null;
  photoFile: File | null;
  startCamera: () => Promise<void>;
  stopCamera: () => void;
  capturePhoto: () => Promise<File | null>;
  retakePhoto: () => void;
}

export function useCamera(): UseCameraReturn {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [status, setStatus] = useState<CameraStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const clearCapturedPhoto = useCallback(() => {
    setPhotoPreviewUrl((prevUrl) => {
      if (prevUrl) {
        URL.revokeObjectURL(prevUrl);
      }
      return null;
    });
    setPhotoFile(null);
  }, []);

  const startCamera = useCallback(async () => {
    setErrorMessage(null);
    clearCapturedPhoto();
    setStatus("starting");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("error");
      setErrorMessage(
        "Este navegador no permite hacer fotografías o requiere una conexión segura (HTTPS)."
      );
      return;
    }

    stopCamera();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      setStatus("ready");
    } catch (err) {
      stopCamera();
      setStatus("error");

      if (err instanceof DOMException) {
        if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
          setErrorMessage(
            "Se ha denegado el permiso para usar la cámara. Actívalo en la configuración del navegador."
          );
          return;
        }
        if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
          setErrorMessage("No se ha encontrado una cámara disponible en este dispositivo.");
          return;
        }
      }

      setErrorMessage("No se ha podido activar la cámara.");
    }
  }, [clearCapturedPhoto, stopCamera]);

  const capturePhoto = useCallback(async (): Promise<File | null> => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) {
      setErrorMessage("La cámara todavía no está lista para hacer la fotografía.");
      return null;
    }

    const targetWidth = 640;
    const aspectRatio = video.videoHeight / video.videoWidth;
    const targetHeight = Math.round(targetWidth * aspectRatio);

    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const context = canvas.getContext("2d");
    if (!context) {
      setErrorMessage("No se pudo inicializar el lienzo de captura.");
      return null;
    }

    // Espejo horizontal para que coincida con la vista frontal natural del usuario
    context.save();
    context.translate(targetWidth, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0, targetWidth, targetHeight);
    context.restore();

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), "image/jpeg", 0.82);
    });

    if (!blob) {
      setErrorMessage("No se ha podido generar la imagen de la cámara.");
      return null;
    }

    const fileName = `foto-${Date.now()}.jpg`;
    const file = new File([blob], fileName, { type: "image/jpeg" });
    const previewUrl = URL.createObjectURL(file);

    clearCapturedPhoto();
    setPhotoFile(file);
    setPhotoPreviewUrl(previewUrl);
    setStatus("captured");
    stopCamera();

    return file;
  }, [clearCapturedPhoto, stopCamera]);

  const retakePhoto = useCallback(() => {
    void startCamera();
  }, [startCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
      clearCapturedPhoto();
    };
  }, [clearCapturedPhoto, stopCamera]);

  return {
    videoRef,
    canvasRef,
    status,
    errorMessage,
    photoPreviewUrl,
    photoFile,
    startCamera,
    stopCamera,
    capturePhoto,
    retakePhoto,
  };
}

