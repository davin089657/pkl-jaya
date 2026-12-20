import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Image,
  StyleSheet,
  Pressable,
  Animated,
  Platform,
  PanResponder,
  LayoutChangeEvent,
} from 'react-native';
import { Text } from 'react-native-paper';
import { Ionicons } from '@expo/vector-icons';
import { getDefaultServerUrl, GeofenceZone } from '../lib/sync';

const TILE_SIZE = 256;
const USE_NATIVE_DRIVER = false;

function recommendedZoom(radiusMeters: number): number {
  if (radiusMeters <= 75) return 17;
  if (radiusMeters <= 220) return 16;
  if (radiusMeters <= 550) return 15;
  if (radiusMeters <= 1200) return 14;
  if (radiusMeters <= 2600) return 13;
  return 12;
}

function clampLat(lat: number): number {
  if (!Number.isFinite(lat)) return -0.1506;
  return Math.max(-85, Math.min(85, lat));
}

function clampLng(lng: number): number {
  if (!Number.isFinite(lng)) return 109.4038;
  return Math.max(-180, Math.min(180, lng));
}

function latLngToWorldPx(lat: number, lng: number, zoom: number): { px: number; py: number } {
  const safeLat = clampLat(lat);
  const safeLng = clampLng(lng);
  const n = Math.pow(2, zoom);
  const xTile = ((safeLng + 180) / 360) * n;
  const latRad = (safeLat * Math.PI) / 180;
  const yTile =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { px: xTile * TILE_SIZE, py: yTile * TILE_SIZE };
}

function worldPxToLatLng(px: number, py: number, zoom: number): { lat: number; lng: number } {
  const n = Math.pow(2, zoom);
  const lng = clampLng((px / (TILE_SIZE * n)) * 360 - 180);
  const mercY = Math.PI * (1 - (2 * py) / (TILE_SIZE * n));
  const lat = clampLat((Math.atan(Math.sinh(mercY)) * 180) / Math.PI);
  return { lat, lng };
}

function metersPerPixel(lat: number, zoom: number): number {
  const latRad = (clampLat(lat) * Math.PI) / 180;
  return Math.max(0.01, (156543.03392 * Math.cos(latRad)) / Math.pow(2, zoom));
}

interface GeofenceMapPreviewProps {
  lat: number;
  lng: number;
  radius: number;
  locationName?: string;
  activeZoneId?: string;
  zones?: GeofenceZone[];
  borderColor: string;
  onPickLocation?: (lat: number, lng: number) => void;
  onSelectZone?: (zoneId: string) => void;
  onDragStateChange?: (dragging: boolean) => void;
}

export function GeofenceMapPreview({
  lat,
  lng,
  radius,
  locationName,
  activeZoneId,
  zones = [],
  borderColor,
  onPickLocation,
  onSelectZone,
  onDragStateChange,
}: GeofenceMapPreviewProps) {
  const safeLat = clampLat(lat);
  const safeLng = clampLng(lng);
  const safeRadius = Number.isFinite(radius) && radius > 0 ? Math.min(5000, Math.max(10, radius)) : 150;
  const [zoom, setZoom] = useState<number>(() => recommendedZoom(safeRadius));
  const [size, setSize] = useState({ width: 340, height: 280 });
  const [dragDelta, setDragDelta] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<any>(null);

  // Simpan refs terbaru agar PanResponder selalu membaca lat/lng/zoom/size & callback terkini
  const stateRef = useRef({
    lat: safeLat,
    lng: safeLng,
    zoom,
    size,
    onPickLocation,
    onDragStateChange,
  });
  stateRef.current = { lat: safeLat, lng: safeLng, zoom, size, onPickLocation, onDragStateChange };

  // Pastikan ScrollView induk tidak pernah terkunci bila komponen peta ter-unmount di tengah drag
  useEffect(() => {
    return () => {
      stateRef.current.onDragStateChange?.(false);
    };
  }, []);

  // Sesuaikan zoom otomatis saat berpindah tingkat radius agar lingkaran tetap nyaman dilihat
  useEffect(() => {
    setZoom(recommendedZoom(safeRadius));
  }, [safeRadius]);

  const mpp = Math.max(0.01, metersPerPixel(safeLat, zoom));
  const rawRadiusPx = safeRadius / mpp;
  const targetDiameter = Math.max(24, Math.min(Math.max(size.width, size.height) * 1.45, rawRadiusPx * 2));

  const animDiameter = useRef(new Animated.Value(targetDiameter)).current;
  const flashAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(animDiameter, {
      toValue: targetDiameter,
      friction: 7,
      tension: 65,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();

    flashAnim.setValue(1);
    Animated.timing(flashAnim, {
      toValue: 0,
      duration: 600,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [targetDiameter, animDiameter, flashAnim]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          setIsDragging(true);
          stateRef.current.onDragStateChange?.(true);
        },
        onPanResponderMove: (_evt, gesture) => {
          setDragDelta({ x: gesture.dx, y: gesture.dy });
        },
        onPanResponderRelease: (evt, gesture) => {
          const { lat: curLat, lng: curLng, zoom: curZoom, size: curSize, onPickLocation: cb } = stateRef.current;
          setIsDragging(false);
          setDragDelta({ x: 0, y: 0 });
          stateRef.current.onDragStateChange?.(false);
          if (!cb) return;

          const { px: curPx, py: curPy } = latLngToWorldPx(curLat, curLng, curZoom);
          const movedDist = Math.hypot(gesture.dx, gesture.dy);

          if (movedDist >= 6) {
            // Geser peta di bawah pin tengah (gaya Grab/Gojek/Maps) -> jatuhkan pin ke titik baru!
            const next = worldPxToLatLng(curPx - gesture.dx, curPy - gesture.dy, curZoom);
            if (Number.isFinite(next.lat) && Number.isFinite(next.lng)) {
              cb(next.lat, next.lng);
            }
          } else {
            // Ketuk langsung 1 titik di peta -> dukung koordinat Native (locationX/Y) & Web (offsetX/Y / clientX/Y)
            const ne: any = evt.nativeEvent || {};
            let localX = typeof ne.locationX === 'number' ? ne.locationX : typeof ne.offsetX === 'number' ? ne.offsetX : null;
            let localY = typeof ne.locationY === 'number' ? ne.locationY : typeof ne.offsetY === 'number' ? ne.offsetY : null;
            if ((localX === null || localY === null) && Platform.OS === 'web' && containerRef.current?.getBoundingClientRect) {
              const rect = containerRef.current.getBoundingClientRect();
              const cx = typeof ne.clientX === 'number' ? ne.clientX : gesture.x0;
              const cy = typeof ne.clientY === 'number' ? ne.clientY : gesture.y0;
              if (Number.isFinite(cx) && Number.isFinite(cy)) {
                localX = cx - rect.left;
                localY = cy - rect.top;
              }
            }
            if (typeof localX === 'number' && typeof localY === 'number') {
              const clickedPx = curPx + (localX - curSize.width / 2);
              const clickedPy = curPy + (localY - curSize.height / 2);
              const next = worldPxToLatLng(clickedPx, clickedPy, curZoom);
              if (Number.isFinite(next.lat) && Number.isFinite(next.lng)) {
                cb(next.lat, next.lng);
              }
            }
          }
        },
        onPanResponderTerminate: () => {
          setIsDragging(false);
          setDragDelta({ x: 0, y: 0 });
          stateRef.current.onDragStateChange?.(false);
        },
      }),
    []
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setSize({ width, height });
    }
  };

  // Titik dunia dasar (tetap stabil saat drag sehingga tile cukup ditranslasi tanpa menembak ulang server tile di setiap piksel)
  const baseWorld = latLngToWorldPx(safeLat, safeLng, zoom);
  const px = baseWorld.px - dragDelta.x;
  const py = baseWorld.py - dragDelta.y;
  const liveCoords = isDragging ? worldPxToLatLng(px, py, zoom) : { lat: safeLat, lng: safeLng };

  const centerTileX = Math.floor(baseWorld.px / TILE_SIZE);
  const centerTileY = Math.floor(baseWorld.py / TILE_SIZE);
  const offsetX = baseWorld.px - centerTileX * TILE_SIZE;
  const offsetY = baseWorld.py - centerTileY * TILE_SIZE;
  const maxTile = Math.pow(2, zoom);

  const tilesX = Math.ceil(size.width / TILE_SIZE / 2) + 2;
  const tilesY = Math.ceil(size.height / TILE_SIZE / 2) + 2;

  const tileBaseUrl = getDefaultServerUrl().replace(/\/+$/, '');
  const tiles = useMemo(() => {
    const out: { key: string; url: string; left: number; top: number }[] = [];
    for (let dx = -tilesX; dx <= tilesX; dx++) {
      for (let dy = -tilesY; dy <= tilesY; dy++) {
        const ty = centerTileY + dy;
        if (ty < 0 || ty >= maxTile) continue;
        const tx = ((centerTileX + dx) % maxTile + maxTile) % maxTile;
        const left = size.width / 2 - offsetX + dx * TILE_SIZE;
        const top = size.height / 2 - offsetY + dy * TILE_SIZE;
        out.push({
          key: `${zoom}_${tx}_${ty}`,
          url: `${tileBaseUrl}/map-tile/${zoom}/${tx}/${ty}.png`,
          left,
          top,
        });
      }
    }
    return out;
  }, [centerTileX, centerTileY, maxTile, offsetX, offsetY, size.height, size.width, tileBaseUrl, tilesX, tilesY, zoom]);

  // Hitung posisi piksel zona geofence LAIN agar semuanya terlihat sekaligus di peta (mis. Kantor + Terminal)
  const otherZonesOverlay = zones
    .filter((z) => z.id !== activeZoneId && Number.isFinite(z.lat) && Number.isFinite(z.lng))
    .map((z) => {
      const zp = latLngToWorldPx(z.lat, z.lng, zoom);
      const sx = size.width / 2 + (zp.px - px);
      const sy = size.height / 2 + (zp.py - py);
      const zRad = Number.isFinite(z.radius) && z.radius > 0 ? z.radius : 150;
      const zDiam = Math.max(18, Math.min(size.width * 1.4, (zRad / mpp) * 2));
      return { zone: z, sx, sy, zDiam, zRad };
    })
    .filter((o) => o.sx > -o.zDiam && o.sx < size.width + o.zDiam && o.sy > -o.zDiam && o.sy < size.height + o.zDiam);

  const circleBorderRadius = animDiameter.interpolate({
    inputRange: [0, 1400],
    outputRange: [0, 700],
  });
  const fillBg = flashAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['rgba(37, 99, 235, 0.22)', 'rgba(37, 99, 235, 0.42)'],
  });

  return (
    <View
      ref={containerRef}
      onLayout={handleLayout}
      style={[
        styles.container,
        { borderColor },
        Platform.OS === 'web'
          ? ({ cursor: isDragging ? 'grabbing' : 'grab', touchAction: 'none', userSelect: 'none' } as any)
          : null,
      ]}
    >
      {/* Lapisan Tile Peta OSM ter-proxy (digeser halus via transform saat dragging) */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          dragDelta.x !== 0 || dragDelta.y !== 0
            ? { transform: [{ translateX: dragDelta.x }, { translateY: dragDelta.y }] }
            : null,
        ]}
      >
        {tiles.map((t) => (
          <Image
            key={t.key}
            source={{ uri: t.url }}
            style={[
              styles.tile,
              {
                left: t.left,
                top: t.top,
              },
            ]}
            resizeMode="cover"
          />
        ))}
      </View>

      {/* Area Interaktif Geser (Drag) & Ketuk (Tap) Peta */}
      <View
        style={StyleSheet.absoluteFill}
        {...panResponder.panHandlers}
        accessibilityLabel="Peta interaktif geofence, geser peta atau ketuk untuk memindahkan titik"
      />

      {/* Lapisan Zona Geofence Lain (Hijau Emerald) agar Admin bisa melihat & memilih Kantor/Terminal bersamaan */}
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {otherZonesOverlay.map(({ zone, sx, sy, zDiam, zRad }) => (
          <View
            key={zone.id}
            pointerEvents="box-none"
            style={{
              position: 'absolute',
              left: sx - zDiam / 2,
              top: sy - zDiam / 2,
              width: zDiam,
              height: zDiam,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View
              pointerEvents="none"
              style={[
                styles.otherZoneCircle,
                { width: zDiam, height: zDiam, borderRadius: zDiam / 2 },
              ]}
            />
            <Pressable
              onPress={() => onSelectZone?.(zone.id)}
              style={styles.otherZoneTag}
            >
              <Ionicons name="location" size={10} color="#FFFFFF" />
              <Text style={styles.otherZoneTagText} numberOfLines={1}>
                {zone.name} ({Math.round(zRad)}m)
              </Text>
            </Pressable>
          </View>
        ))}
      </View>

      {/* Lingkaran Radius Zona Aktif + Pin Tengah yang Terangkat Saat Digeser */}
      <View pointerEvents="none" style={styles.centerOverlay}>
        <Animated.View
          style={[
            styles.radiusCircle,
            {
              width: animDiameter,
              height: animDiameter,
              borderRadius: circleBorderRadius,
              backgroundColor: fillBg,
              borderStyle: isDragging ? 'dashed' : 'solid',
            },
          ]}
        >
          <View style={styles.innerCenterDot} />
        </Animated.View>

        {/* Bayangan titik jatuh di tanah saat pin sedang digeser */}
        {isDragging && <View style={styles.pinGroundShadow} />}

        {/* Pin Lokasi Aktif */}
        <View style={[styles.pinWrap, isDragging && { transform: [{ translateY: -9 }, { scale: 1.08 }] }]}>
          <View style={styles.pinHead}>
            <Ionicons name="location" size={16} color="#FFFFFF" />
          </View>
          <View style={styles.pinTip} />
        </View>
      </View>

      {/* Badge Kiri Atas: Nama Zona & Radius Aktif */}
      <View pointerEvents="none" style={styles.legendPill}>
        <View style={styles.legendDot} />
        <Text style={styles.legendText} numberOfLines={1}>
          {locationName ? `${locationName} • ` : ''}Radius {Math.round(safeRadius)}m
        </Text>
      </View>

      {/* Tombol Zoom Kanan Atas (hingga Zoom 19 untuk presisi bangunan 30-50m) */}
      <View style={styles.zoomCol}>
        <Pressable
          onPress={() => setZoom((z) => Math.min(19, z + 1))}
          style={styles.zoomBtn}
          accessibilityLabel="Perbesar peta"
        >
          <Ionicons name="add" size={16} color="#0F172A" />
        </Pressable>
        <View style={styles.zoomDivider} />
        <Pressable
          onPress={() => setZoom((z) => Math.max(11, z - 1))}
          style={styles.zoomBtn}
          accessibilityLabel="Perkecil peta"
        >
          <Ionicons name="remove" size={16} color="#0F172A" />
        </Pressable>
      </View>

      {/* Bar Bawah: Petunjuk Geser + Koordinat Live */}
      <View pointerEvents="none" style={styles.bottomBar}>
        <Text style={styles.hintText} numberOfLines={1}>
          {isDragging
            ? `Lepaskan di: ${liveCoords.lat.toFixed(5)}, ${liveCoords.lng.toFixed(5)}`
            : 'Geser peta atau ketuk untuk pindahkan titik'}
        </Text>
        <Text style={styles.attrText}>
          {zones.length > 1 ? `${zones.length} zona • © OSM` : '© OSM'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    height: 280,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#E2E8F0',
    marginTop: 10,
  },
  tile: {
    position: 'absolute',
    width: TILE_SIZE,
    height: TILE_SIZE,
  },
  otherZoneCircle: {
    position: 'absolute',
    backgroundColor: 'rgba(16, 185, 129, 0.20)',
    borderWidth: 2,
    borderColor: 'rgba(5, 150, 105, 0.85)',
  },
  otherZoneTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(5, 150, 105, 0.92)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    maxWidth: 150,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.65)',
  },
  otherZoneTagText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '700',
  },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radiusCircle: {
    position: 'absolute',
    borderWidth: 2.2,
    borderColor: 'rgba(37, 99, 235, 0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
  },
  innerCenterDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(37, 99, 235, 0.5)',
  },
  pinGroundShadow: {
    position: 'absolute',
    width: 14,
    height: 6,
    borderRadius: 7,
    backgroundColor: 'rgba(15, 23, 42, 0.32)',
  },
  pinWrap: {
    alignItems: 'center',
    marginBottom: 24,
  },
  pinHead: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#2563EB',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 5,
    elevation: 5,
  },
  pinTip: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#2563EB',
    marginTop: -2,
  },
  legendPill: {
    position: 'absolute',
    top: 10,
    left: 10,
    maxWidth: '72%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.80)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.5)',
  },
  legendDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: 'rgba(59, 130, 246, 0.85)',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
  },
  legendText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1,
  },
  zoomCol: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.14)',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
    elevation: 3,
  },
  zoomBtn: {
    width: 30,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomDivider: {
    height: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.12)',
  },
  bottomBar: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.76)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  hintText: {
    color: '#F8FAFC',
    fontSize: 10.5,
    fontWeight: '600',
    flex: 1,
  },
  attrText: {
    color: '#CBD5E1',
    fontSize: 9.5,
    fontWeight: '600',
  },
});
