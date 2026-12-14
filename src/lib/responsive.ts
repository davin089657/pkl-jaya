import { useWindowDimensions } from 'react-native';

export interface ResponsiveInfo {
  width: number;
  height: number;
  isSmallMobile: boolean;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isLargeDesktop: boolean;
  isWide: boolean;
  isLandscape: boolean;
  contentMaxWidth: number;
  horizontalPadding: number;
  gridColumns: number;
  cardGap: number;
  scaleFont: (base: number) => number;
}

export function useResponsive(): ResponsiveInfo {
  const { width, height } = useWindowDimensions();
  const isSmallMobile = width < 380;
  const isMobile = width < 640;
  const isTablet = width >= 640 && width < 960;
  const isDesktop = width >= 960;
  const isLargeDesktop = width >= 1280;
  const isWide = width >= 640;
  const isLandscape = width > height;

  const contentMaxWidth = isLargeDesktop ? 1140 : isDesktop ? 1040 : isTablet ? 780 : width;
  const horizontalPadding = isDesktop ? 28 : isTablet ? 24 : isSmallMobile ? 12 : 16;
  const gridColumns = isDesktop ? 5 : isTablet ? 4 : 3;
  const cardGap = isDesktop ? 16 : isTablet ? 14 : isSmallMobile ? 10 : 12;

  const scaleFont = (base: number) => {
    if (isSmallMobile) return Math.round((base * 0.92) * 10) / 10;
    if (isLargeDesktop) return Math.round((base * 1.04) * 10) / 10;
    return base;
  };

  return {
    width,
    height,
    isSmallMobile,
    isMobile,
    isTablet,
    isDesktop,
    isLargeDesktop,
    isWide,
    isLandscape,
    contentMaxWidth,
    horizontalPadding,
    gridColumns,
    cardGap,
    scaleFont,
  };
}
