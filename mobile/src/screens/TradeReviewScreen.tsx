import { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  TextInput,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import { useAuthStore } from '../stores/authStore';
import { AlreadyReviewedError, submitTradeReview } from '../services/reputationService';

type Props = StackScreenProps<RootStackParamList, 'TradeReview'>;

export const MAX_REVIEW_LENGTH = 500;
const RATING_LABELS = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];

/** Shown automatically once a trade settles; see TradeDetailScreen. */
export default function TradeReviewScreen({ route, navigation }: Props) {
  const { tradeId } = route.params;
  const insets = useSafeAreaInsets();
  const { token } = useAuthStore();

  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<'submitted' | 'already_reviewed' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const close = () => navigation.navigate('TradeDetail', { tradeId });

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await submitTradeReview(tradeId, { rating, comment }, token);
      setOutcome('submitted');
    } catch (err) {
      if (err instanceof AlreadyReviewedError) {
        setOutcome('already_reviewed');
      } else {
        setError(err instanceof Error ? err.message : 'Could not submit your review. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (outcome) {
    return (
      <View style={[styles.container, styles.centered, { paddingTop: insets.top }]}>
        <View style={styles.doneCard}>
          <Text style={styles.doneTitle}>
            {outcome === 'submitted' ? 'Review submitted' : 'Already reviewed'}
          </Text>
          <Text style={styles.doneBody}>
            {outcome === 'submitted'
              ? 'Thank you. Your rating helps other traders know who to trust.'
              : 'You have already submitted a review for this trade.'}
          </Text>
          <TouchableOpacity
            style={styles.submitBtn}
            onPress={close}
            accessibilityRole="button"
            testID="review-done"
          >
            <Text style={styles.submitBtnText}>Back to trade</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const disabled = submitting || rating === 0;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Rate this trade</Text>
        <TouchableOpacity
          onPress={close}
          disabled={submitting}
          accessibilityRole="button"
          testID="review-skip"
        >
          <Text style={styles.skipText}>Skip</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>The trade is settled. How was your counterparty?</Text>
          <View style={styles.starsRow}>
            {[1, 2, 3, 4, 5].map((n) => (
              <TouchableOpacity
                key={n}
                onPress={() => setRating(n)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${n} ${n === 1 ? 'star' : 'stars'}`}
                accessibilityState={{ selected: n === rating }}
                testID={`review-star-${n}`}
              >
                <Text style={[styles.star, n <= rating && styles.starFilled]}>★</Text>
              </TouchableOpacity>
            ))}
          </View>
          {rating > 0 && <Text style={styles.ratingLabel}>{RATING_LABELS[rating]}</Text>}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Comment (optional)</Text>
          <TextInput
            style={styles.commentInput}
            multiline
            placeholder="Share your experience with this trader"
            placeholderTextColor="#767676"
            value={comment}
            onChangeText={setComment}
            textAlignVertical="top"
            maxLength={MAX_REVIEW_LENGTH}
            accessibilityLabel="Comment, optional"
            testID="review-comment"
          />
          <Text style={styles.charCount}>
            {comment.length}/{MAX_REVIEW_LENGTH}
          </Text>
        </View>

        {error && (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        )}

        <TouchableOpacity
          style={[styles.submitBtn, disabled && styles.btnDisabled]}
          onPress={handleSubmit}
          disabled={disabled}
          accessibilityRole="button"
          testID="review-submit"
        >
          {submitting ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.submitBtnText}>Submit review</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4f0' },
  centered: { justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e8e0',
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a' },
  skipText: { fontSize: 16, color: '#2d6a2d', fontWeight: '600', paddingVertical: 8, paddingLeft: 16 },
  content: { padding: 16, gap: 16 },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 16, gap: 12 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#1a3a1a' },
  starsRow: { flexDirection: 'row', gap: 8, justifyContent: 'center' },
  star: { fontSize: 40, color: '#d0d0d0' },
  starFilled: { color: '#F59E0B' },
  ratingLabel: { textAlign: 'center', fontSize: 14, fontWeight: '600', color: '#92400E' },
  commentInput: {
    borderWidth: 1,
    borderColor: '#e0e8e0',
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    color: '#333',
    minHeight: 100,
  },
  charCount: { textAlign: 'right', fontSize: 12, color: '#666' },
  error: { color: '#B91C1C', fontSize: 14 },
  submitBtn: {
    backgroundColor: '#2d6a2d',
    borderRadius: 10,
    paddingVertical: 16,
    paddingHorizontal: 28,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.5 },
  submitBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  doneCard: { margin: 24, backgroundColor: '#fff', borderRadius: 12, padding: 32, gap: 16 },
  doneTitle: { fontSize: 20, fontWeight: '700', color: '#1a3a1a', textAlign: 'center' },
  doneBody: { fontSize: 14, color: '#555', textAlign: 'center' },
});
