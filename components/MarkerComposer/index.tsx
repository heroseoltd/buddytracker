import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';

import { MarkerIcon } from '@/components/PartyMap/MarkerIcon';
import { colors, radius, space, type } from '@/lib/theme';
import type { MarkerType } from '@/types/party';

const LABELS: Record<MarkerType, string> = {
  hazard: 'Hazard',
  water: 'Water',
  camp: 'Camp',
  viewpoint: 'Viewpoint',
  meet_here: 'Meet here',
  cars: 'Cars',
  summit: 'Summit',
  bail_out: 'Bail-out',
};

export type MarkerComposerResult = {
  type: MarkerType;
  note: string | null;
  noteHidden: boolean;
  localImageUri: string | null;
  localImageMime: string | null;
  /** Publish to app-wide community map as well as this trip. */
  shareGlobally: boolean;
};

type Props = {
  type: MarkerType | null;
  visible: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (result: MarkerComposerResult) => void;
};

export function MarkerComposer({ type, visible, busy, onCancel, onConfirm }: Props) {
  const [note, setNote] = useState('');
  const [noteHidden, setNoteHidden] = useState(false);
  const [shareGlobally, setShareGlobally] = useState(false);
  const [usePhoto, setUsePhoto] = useState(false);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string | null>(null);

  if (!type) return null;

  const reset = () => {
    setNote('');
    setNoteHidden(false);
    setShareGlobally(false);
    setUsePhoto(false);
    setImageUri(null);
    setImageMime(null);
  };

  const cancel = () => {
    reset();
    onCancel();
  };

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setImageUri(asset.uri);
    setImageMime(asset.mimeType ?? 'image/jpeg');
    setUsePhoto(true);
  };

  const confirm = () => {
    onConfirm({
      type,
      note: note.trim() || null,
      noteHidden: noteHidden && Boolean(note.trim()),
      localImageUri: usePhoto ? imageUri : null,
      localImageMime: usePhoto ? imageMime : null,
      shareGlobally,
    });
    reset();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={cancel}>
      <Pressable style={styles.backdrop} onPress={cancel}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <Text style={styles.title}>Place {LABELS[type]}</Text>
          <Text style={styles.sub}>Shared with everyone in this trip.</Text>

          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Optional note"
            placeholderTextColor={colors.textFaint}
            maxLength={200}
            multiline
            style={styles.input}
          />

          <View style={styles.row}>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Hide note from party</Text>
              <Text style={styles.rowSub}>Only you will see the note text.</Text>
            </View>
            <Switch
              value={noteHidden}
              onValueChange={setNoteHidden}
              disabled={!note.trim()}
              trackColor={{ true: colors.accent, false: colors.line }}
              thumbColor="#fff"
            />
          </View>

          <View style={styles.row}>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Share with all Trailmates users</Text>
              <Text style={styles.rowSub}>
                Nearby walkers see this camp / water / hazard on their map too.
              </Text>
            </View>
            <Switch
              value={shareGlobally}
              onValueChange={setShareGlobally}
              trackColor={{ true: colors.accent, false: colors.line }}
              thumbColor="#fff"
            />
          </View>

          <Text style={styles.sectionLabel}>Pin appearance</Text>
          <View style={styles.modeRow}>
            <Pressable
              onPress={() => setUsePhoto(false)}
              style={[styles.modeChip, !usePhoto && styles.modeChipOn]}
            >
              <MarkerIcon type={type} size={22} />
              <Text style={[styles.modeText, !usePhoto && styles.modeTextOn]}>Icon</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (!imageUri) void pickPhoto();
                else setUsePhoto(true);
              }}
              style={[styles.modeChip, usePhoto && styles.modeChipOn]}
            >
              <Text style={[styles.modeText, usePhoto && styles.modeTextOn]}>Photo</Text>
            </Pressable>
          </View>

          {usePhoto ? (
            <View style={styles.photoRow}>
              {imageUri ? (
                <Image source={{ uri: imageUri }} style={styles.preview} />
              ) : (
                <View style={[styles.preview, styles.previewEmpty]}>
                  <Text style={styles.rowSub}>No photo</Text>
                </View>
              )}
              <Pressable onPress={() => void pickPhoto()} style={styles.photoBtn}>
                <Text style={styles.photoBtnText}>{imageUri ? 'Change photo' : 'Choose photo'}</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Pressable onPress={cancel} style={styles.btn} disabled={busy}>
              <Text style={styles.btnText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={confirm}
              style={[styles.btn, styles.btnPrimary]}
              disabled={busy || (usePhoto && !imageUri)}
            >
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.btnPrimaryText}>Place pin</Text>
              )}
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxl,
  },
  title: { color: colors.text, ...type.title },
  sub: { color: colors.textFaint, ...type.caption },
  input: {
    minHeight: 72,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.md,
    color: colors.text,
    ...type.body,
    textAlignVertical: 'top',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, ...type.label },
  rowSub: { color: colors.textFaint, ...type.caption },
  sectionLabel: { color: colors.textSoft, ...type.label, marginTop: space.xs },
  modeRow: { flexDirection: 'row', gap: space.sm },
  modeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.md,
  },
  modeChipOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  modeText: { color: colors.textSoft, ...type.label },
  modeTextOn: { color: colors.text },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  preview: { width: 56, height: 56, borderRadius: 10, backgroundColor: colors.surfaceRaised },
  previewEmpty: { alignItems: 'center', justifyContent: 'center' },
  photoBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
  },
  photoBtnText: { color: colors.text, ...type.label },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.sm },
  btn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
  },
  btnPrimary: { backgroundColor: colors.accent, borderColor: colors.accent },
  btnText: { color: colors.text, ...type.label },
  btnPrimaryText: { color: '#fff', ...type.label },
});
