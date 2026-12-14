import React from 'react';
import { View, StyleSheet, ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

export type IconFamily = 'ion' | 'mci';

export interface GradientIconProps {
  name: string;
  family?: IconFamily;
  colors: readonly [string, string, ...string[]];
  size?: number;
  iconSize?: number;
  borderRadius?: number;
  iconColor?: string;
  shadowColor?: string;
  badgeCount?: number;
  badgeColor?: string;
  badgeBorderColor?: string;
  style?: ViewStyle;
}

export function GradientIcon({
  name,
  family = 'ion',
  colors,
  size = 46,
  iconSize,
  borderRadius,
  iconColor = '#FFFFFF',
  shadowColor,
  badgeCount,
  badgeColor = '#EF4444',
  badgeBorderColor = '#FFFFFF',
  style,
}: GradientIconProps) {
  const radius = borderRadius ?? Math.round(size * 0.32);
  const resolvedIconSize = iconSize ?? Math.round(size * 0.48);

  return (
    <View style={[styles.outer, { width: size, height: size }, style]}>
      <LinearGradient
        colors={colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          styles.gradientBox,
          {
            width: size,
            height: size,
            borderRadius: radius,
            shadowColor: shadowColor ?? colors[0],
          },
        ]}
      >
        {/* Subtle top specular highlight for crisp 3D depth */}
        <View
          pointerEvents="none"
          style={[
            styles.specular,
            {
              borderRadius: radius,
            },
          ]}
        />
        {family === 'mci' ? (
          <MaterialCommunityIcons
            name={name as keyof typeof MaterialCommunityIcons.glyphMap}
            size={resolvedIconSize}
            color={iconColor}
          />
        ) : (
          <Ionicons
            name={name as keyof typeof Ionicons.glyphMap}
            size={resolvedIconSize}
            color={iconColor}
          />
        )}
      </LinearGradient>

      {typeof badgeCount === 'number' && badgeCount > 0 && (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: badgeColor,
              borderColor: badgeBorderColor,
            },
          ]}
        >
          <Text style={styles.badgeText}>{badgeCount > 99 ? '99+' : badgeCount}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradientBox: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 10,
    elevation: 5,
  },
  specular: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    borderTopColor: 'rgba(255, 255, 255, 0.48)',
  },
  badge: {
    position: 'absolute',
    top: -6,
    right: -7,
    minWidth: 21,
    height: 21,
    borderRadius: 11,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 4,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    lineHeight: 12,
  },
});
