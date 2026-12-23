import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import {
  ABOUT_MAX,
  checkCommunityText,
  COMMUNITY_TOPICS,
  createCommunity,
  fetchCommunity,
  HANDLE_RULE,
  NAME_MAX,
  tidyHandle,
  updateCommunity,
  COMMUNITIES_SHOWN,
} from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { colors, font, radius, space } from '@/theme';

// Make a community: a name, an @handle (its own address, can't be changed later), a topic and a short description.
// With `edit` (a community's id): change its name, topic and description (the owner and mods).
// After making one you are its owner, and its page opens.
function NewCommunity() {
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const { userId } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [handleTouched, setHandleTouched] = useState(false);
  const [about, setAbout] = useState('');
  const [topic, setTopic] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!!edit);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!edit) return;
    fetchCommunity(edit, userId)
      .then(({ community }) => {
        if (!community) return;
        setName(community.name);
        setHandle(community.handle);
        setAbout(community.description);
        setTopic(community.topic);
      })
      .catch((error) => setProblem(friendlyError(error)))
      .finally(() => setLoading(false));
  }, [edit, userId]);

  // Until you type your own @handle, one is made from the name ("Dark Souls fans" → darksoulsfans).
  function changeName(text: string) {
    setName(text);
    if (!edit && !handleTouched) setHandle(text.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 30));
  }

  function check(): string | null {
    const cleanName = name.trim();
    if (cleanName.length < 3 || cleanName.length > NAME_MAX) return `The name needs 3 to ${NAME_MAX} characters`;
    if (!edit && !HANDLE_RULE.test(tidyHandle(handle))) return 'The @handle needs 3 to 30 letters, numbers or _';
    if (!topic) return 'Pick a topic';
    if (about.trim().length > ABOUT_MAX) return `The description can be ${ABOUT_MAX} characters at most`;
    return (
      checkClean(cleanName, 'name') ??
      (edit ? null : checkClean(tidyHandle(handle), 'name')) ??
      checkCommunityText(cleanName) ??
      checkCommunityText(about)
    );
  }

  async function save() {
    const wrong = check();
    if (wrong) {
      setProblem(wrong);
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      if (edit) {
        await updateCommunity(userId, edit, { name, description: about, topic: topic! });
        showToast('Saved');
        router.back();
      } else {
        const id = await createCommunity(userId, { name, handle, description: about, topic: topic! });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        router.replace(`/communities/${id}`);
      }
    } catch (error) {
      setProblem(friendlyError(error));
      setSaving(false);
    }
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title={edit ? 'Edit community' : 'New community'} />
      {loading ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xl }]} keyboardShouldPersistTaps="handled">
            <TextField label="Name" value={name} onChangeText={changeName} placeholder="Dark Souls fans" maxLength={NAME_MAX} autoFocus={!edit} />
            {edit ? (
              <Text style={styles.handleNote}>@{handle} (an @handle can’t be changed)</Text>
            ) : (
              <TextField
                label="@handle"
                prefix="@"
                value={handle}
                onChangeText={(text) => {
                  setHandleTouched(true);
                  setHandle(text.toLowerCase().replace(/[^a-z0-9_]/g, ''));
                }}
                placeholder="darksouls"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={30}
                hint="Letters, numbers and _ only. It can’t be changed later."
              />
            )}
            <Text style={styles.label}>Topic</Text>
            <View style={styles.topics}>
              {COMMUNITY_TOPICS.map((t) => {
                const on = t.key === topic;
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setTopic(t.key);
                    }}
                    style={[styles.topic, on && styles.topicOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}>
                    <Text style={[styles.topicText, on && styles.topicTextOn]}>{t.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <TextField
              label="Description (optional)"
              value={about}
              onChangeText={setAbout}
              placeholder="What is this community about?"
              multiline
              maxLength={ABOUT_MAX}
              hint={`${about.length}/${ABOUT_MAX}`}
            />
            <Text style={styles.rules}>
              Everyone on Peekaboo can find and join it. Keep it kind: no hate, no harm, nothing sexual and no spam. You can make
              people mods and remove people who break the rules.
            </Text>
            {problem ? <Text style={styles.problem}>{problem}</Text> : null}
            <PillButton title={edit ? 'Save' : 'Create community'} onPress={save} loading={saving} />
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xl,
  },
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  label: {
    ...font.label,
    marginBottom: -space.sm,
  },
  handleNote: {
    ...font.small,
  },
  topics: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  topic: {
    paddingHorizontal: space.md,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  topicOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  topicText: {
    fontSize: 14,
    color: colors.text,
  },
  topicTextOn: {
    color: colors.onAccent,
    fontWeight: '700',
  },
  rules: {
    ...font.small,
    lineHeight: 19,
  },
  problem: {
    ...font.small,
    color: colors.red,
  },
});

// 👥 Communities are hidden for now (COMMUNITIES_SHOWN in lib/communities.ts). While they are, this screen is never
// drawn: an old link that still leads here goes back to Home instead. Nothing is deleted – one switch brings it back.
export default function NewCommunityRoute() {
  useEffect(() => {
    if (!COMMUNITIES_SHOWN) router.dismissTo('/');
  }, []);
  return COMMUNITIES_SHOWN ? <NewCommunity /> : null;
}
