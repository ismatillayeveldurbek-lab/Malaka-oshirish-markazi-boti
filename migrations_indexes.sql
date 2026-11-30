-- PostgreSQL indekslari. Bir necha marta ishga tushirish xavfsiz.

CREATE INDEX IF NOT EXISTS idx_users_user_id ON user_prefs(user_id);
CREATE INDEX IF NOT EXISTS idx_scores_subject_teacher ON teacher_scores(subject_key, teacher_key);
CREATE INDEX IF NOT EXISTS idx_scores_updated_at ON teacher_scores(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_scores_created_at ON teacher_scores(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scores_score ON teacher_scores(score);
CREATE INDEX IF NOT EXISTS idx_complaints_user_id ON complaints(user_id);
CREATE INDEX IF NOT EXISTS idx_complaints_type_id ON complaints(type, id DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_created_at ON complaints(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_db_subjects_sort_order ON db_subjects(sort_order, subject_key);
CREATE INDEX IF NOT EXISTS idx_db_teachers_subject_key ON db_teachers(subject_key);
CREATE INDEX IF NOT EXISTS idx_db_teachers_teacher_key ON db_teachers(teacher_key);
