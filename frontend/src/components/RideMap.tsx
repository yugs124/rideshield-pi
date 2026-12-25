import React from 'react';
import { StyleSheet } from 'react-native';
import MapView, { Marker, Circle, PROVIDER_DEFAULT } from 'react-native-maps';
import { theme } from '../theme';

const DARK_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#1a1a1f' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0c0c0f' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8a92' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#272730' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0f1a24' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
];

export function RideMap({ latitude, longitude, speedKph }: { latitude: number; longitude: number; speedKph: number }) {
  return (
    <MapView
      provider={PROVIDER_DEFAULT}
      style={StyleSheet.absoluteFill}
      customMapStyle={DARK_STYLE}
      region={{ latitude, longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 }}
    >
      <Marker coordinate={{ latitude, longitude }} title="Bike" description={`${Math.round(speedKph)} km/h`} />
      <Circle
        center={{ latitude, longitude }}
        radius={120}
        strokeColor={theme.color.brand}
        fillColor="rgba(230,57,70,0.15)"
      />
    </MapView>
  );
}
