import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Image,
  StyleSheet,
  Pressable,
  Animated,
  Platform,
  LayoutChangeEvent,
  GestureResponderEvent,
} from 'react-native';
import { Text } from 'react-native-paper';
import { Ionicons } from '@expo/vector-icons';
import { getDefaultServerUrl } from '../lib/sync';

const TILE_SIZE = 256;
const USE_NATIVE_DRIVER = false; // Animating width/height/borderRadius smoothly for true circle geometry

function recommendedZoom(radiusMeters: number): number {
  if (radiusMeters <= 200) return 16;
  if (radiusMeters <= 550) return 15;
  if (radiusMeters <= 1200) return 14;
  if (radiusMeters <= 2600) return 13;
  return 12;
}

function latLngToWorldPx(lat: number, lng: number, zoom: number): { px: number; py: number } {
  const n = Math.pow(2, zoom);
  const xTile = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yTile =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { px: xTile * TILE_SIZE, py: yTile * TILE_SIZE };
}

function worldPxToLatLng(px: number, py: number, zoom: number): { lat: number; lng: number } {
  const n = Math.pow(2, zoom);
  const lng = (px / (TILE_SIZE * n)) * 360 - 180;
  const mercY = Math.PI * (1 - (2 * py) / (TILE_SIZE * n));
  const lat = (Math.atan(Math.sinh(mercY)) * 180) / Math.PI;
  return { lat, lng };
}

function metersPerPixel(lat: number, zoom: number): number {
  const latRad = (lat * Math.PI) / 180;
  return (156543.03392 * Math.cos(latRad)) / Math.pow(2, zoom);
}

interface GeofenceMapPreviewProps {
  lat: number;
  lng: number;
  radius: number;
  borderColor: string;
  onPickLocation?: (lat: number, lng: number) => void;
}

export function GeofenceMapPreview({
  lat,
  lng,
  radius,
  borderColor,
  onPickLocation,
}: GeofenceMapPreviewProps) {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? Math.min(5000, Math.max(10, radius)) : 150;
  const [zoom, setZoom] = useState<number>(() => recommendedZoom(safeRadius));
  const [size, setSize] = useState({ width: 340, height: 240 });

  // Auto-adjust zoom smoothly when radius jumps tiers so the entire blue attendance zone stays visible
  useEffect(() => {
    setZoom(recommendedZoom(safeRadius));
  }, [safeRadius]);

  const mpp = Math.max(0.01, metersPerPixel(lat, zoom));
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

    // Subtle translucent blue highlight pulse whenever radius is changed/pressed
    flashAnim.setValue(1);
    Animated.timing(flashAnim, {
      toValue: 0,
      duration: 650,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [targetDiameter, animDiameter, flashAnim]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setSize({ width, height });
    }
  };

  const { px, py } = latLngToWorldPx(lat, lng, zoom);
  const centerTileX = Math.floor(px / TILE_SIZE);
  const centerTileY = Math.floor(py / TILE_SIZE);
  const offsetX = px - centerTileX * TILE_SIZE;
  const offsetY = py - centerTileY * TILE_SIZE;
  const maxTile = Math.pow(2, zoom);

  const tilesX = Math.ceil(size.width / TILE_SIZE / 2) + 1;
  const tilesY = Math.ceil(size.height / TILE_SIZE / 2) + 1;

  const tileBaseUrl = getDefaultServerUrl().replace(/\/+$/, '');
  const tiles: { key: string; url: string; left: number; top: number }[] = [];
  for (let dx = -tilesX; dx <= tilesX; dx++) {
    for (let dy = -tilesY; dy <= tilesY; dy++) {
      const ty = centerTileY + dy;
      if (ty < 0 || ty >= maxTile) continue;
      const tx = ((centerTileX + dx) % maxTile + maxTile) % maxTile;
      const left = size.width / 2 - offsetX + dx * TILE_SIZE;
      const top = size.height / 2 - offsetY + dy * TILE_SIZE;
      tiles.push({
        key: `${zoom}_${tx}_${ty}_${dx}_${dy}`,
        url: `${tileBaseUrl}/map-tile/${zoom}/${tx}/${ty}.png`,
        left,
        top,
      });
    }
  }

  const handleMapPress = (e: GestureResponderEvent) => {
    if (!onPickLocation) return;
    const { locationX, locationY } = e.nativeEvent;
    if (typeof locationX !== 'number' || typeof locationY !== 'number') return;
    const clickedPx = px + (locationX - size.width / 2);
    const clickedPy = py + (locationY - size.height / 2);
    const next = worldPxToLatLng(clickedPx, clickedPy, zoom);
    if (Number.isFinite(next.lat) && Number.isFinite(next.lng)) {
      onPickLocation(next.lat, next.lng);
    }
  };

  const circleBorderRadius = animDiameter.interpolate({
    inputRange: [0, 1200],
    outputRange: [0, 600],
  });
  const fillBg = flashAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['rgba(37, 99, 235, 0.24)', 'rgba(37, 99, 235, 0.42)'],
  });

  return (
    <View
      onLayout={handleLayout}
      style={[styles.container, { borderColor }]}
    >
      {/* Map Tiles Layer (pointerEvents none so tap coordinates always match viewport) */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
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

      {/* Interactive Tap Surface to Move Geofence Pin */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={handleMapPress}
        accessibilityLabel="Peta lokasi geofence, ketuk untuk memindahkan titik lokasi"
      />

      {/* True-Scale Translucent Blue Geofence Radius Overlay */}
      <View pointerEvents="none" style={styles.centerOverlay}>
        <Animated.View
          style={[
            styles.radiusCircle,
            {
              width: animDiameter,
              height: animDiameter,
              borderRadius: circleBorderRadius,
              backgroundColor: fillBg,
            },
          ]}
        >
          {/* Crisp subtle inner ring for visual precision */}
          <View style={styles.innerCenterDot} />
        </Animated.View>

        {/* Pin Marker */}
        <View style={styles.pinWrap}>
          <View style={styles.pinHead}>
            <Ionicons name="location" size={16} color="#FFFFFF" />
          </View>
          <View style={styles.pinTip} />
        </View>
      </View>

      {/* Top-Left Radius Legend Pill */}
      <View pointerEvents="none" style={styles.legendPill}>
        <View style={styles.legendDot} />
        <Text style={styles.legendText}>
          Area Absen: Radius {Math.round(safeRadius)}m
        </Text>
      </View>

      {/* Top-Right Zoom Controls */}
      <View style={styles.zoomCol}>
        <Pressable
          onPress={() => setZoom((z) => Math.min(18, z + 1))}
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

      {/* Bottom Interactive Hint + Attribution */}
      <View pointerEvents="none" style={styles.bottomBar}>
        <Text style={styles.hintText} numberOfLines={1}>
          Ketuk peta untuk geser titik • Area biru = jangkauan absen
        </Text>
        <Text style={styles.attrText}>© OSM</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    height: 240,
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
    backgroundColor: 'rgba(37, 99, 235, 0.45)',
  },
  pinWrap: {
    alignItems: 'center',
    marginBottom: 24,
  },
  pinHead: {
    width: 28,
    height: 28,
    borderRadius: 14,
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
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
    backgroundColor: 'rgba(59, 130, 246, 0.75)',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
  },
  legendText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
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
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  hintText: {
    color: '#F8FAFC',
    fontSize: 10,
    fontWeight: '600',
    flex: 1,
  },
  attrText: {
    color: '#CBD5E1',
    fontSize: 9.5,
    fontWeight: '600',
  },
});
