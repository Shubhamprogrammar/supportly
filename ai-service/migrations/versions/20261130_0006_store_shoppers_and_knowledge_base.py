"""store shoppers and knowledge base

The service now runs behind the Node backend: users become store shoppers keyed by
(store_id, external_id), logins and personal-productivity tables go away, and the
store knowledge base (documents + chunks with embeddings) is added.

Existing users are kept under store "legacy" (external_id = their old email) so no
conversation or memory history is lost.

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector

revision: str = "0006"
down_revision: str | Sequence[str] | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EMBEDDING_DIMENSIONS = 1536


def upgrade() -> None:
    # --- logins and personal productivity are gone ---
    op.drop_table("refresh_tokens")
    op.drop_table("reminders")
    op.drop_table("tasks")

    # --- users become store shoppers ---
    op.add_column("users", sa.Column("store_id", sa.String(length=64), nullable=True))
    op.add_column("users", sa.Column("external_id", sa.String(length=128), nullable=True))
    op.execute("UPDATE users SET store_id = 'legacy', external_id = left(email, 128)")
    op.alter_column("users", "store_id", nullable=False)
    op.alter_column("users", "external_id", nullable=False)
    op.drop_constraint(op.f("ck_users_email_lowercase"), "users", type_="check")
    op.drop_constraint(op.f("uq_users_email"), "users", type_="unique")
    op.drop_column("users", "email")
    op.drop_column("users", "password_hash")
    op.create_unique_constraint(
        op.f("uq_users_store_customer"), "users", ["store_id", "external_id"]
    )

    # --- old personal-companion values mapped onto the support ones ---
    op.execute(
        "UPDATE memories SET category = 'other' "
        "WHERE category IN ('goal', 'learning', 'project', 'routine')"
    )
    op.execute(
        "UPDATE user_preferences SET personality = 'friendly' "
        "WHERE personality NOT IN ('friendly', 'professional', 'concise')"
    )

    # --- knowledge base ---
    op.create_table(
        "kb_documents",
        sa.Column("store_id", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column(
            "source_type",
            sa.Enum(
                "file", "url", "text", name="knowledgesourcetype", native_enum=False, length=32
            ),
            nullable=False,
        ),
        sa.Column("source_ref", sa.String(length=2000), nullable=True),
        sa.Column(
            "status",
            sa.Enum(
                "processing",
                "ready",
                "failed",
                name="knowledgestatus",
                native_enum=False,
                length=32,
            ),
            nullable=False,
        ),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("chunk_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("char_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("times_used", sa.Integer(), server_default="0", nullable=False),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_kb_documents")),
    )
    op.create_index(
        "ix_kb_documents_store_id_created_at", "kb_documents", ["store_id", "created_at"]
    )
    op.create_table(
        "kb_chunks",
        sa.Column("document_id", sa.UUID(), nullable=False),
        sa.Column("store_id", sa.String(length=64), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("heading", sa.String(length=500), nullable=True),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("token_count", sa.Integer(), nullable=False),
        sa.Column("embedding", Vector(EMBEDDING_DIMENSIONS), nullable=False),
        sa.Column(
            "search_vector",
            sa.dialects.postgresql.TSVECTOR(),
            sa.Computed(
                "to_tsvector('english', coalesce(heading, '') || ' ' || content)", persisted=True
            ),
            nullable=True,
        ),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["kb_documents.id"],
            name=op.f("fk_kb_chunks_document_id_kb_documents"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_kb_chunks")),
    )
    op.create_index("ix_kb_chunks_store_id", "kb_chunks", ["store_id"])
    op.create_index("ix_kb_chunks_document_id_position", "kb_chunks", ["document_id", "position"])
    op.create_index("ix_kb_chunks_search", "kb_chunks", ["search_vector"], postgresql_using="gin")


def downgrade() -> None:
    raise NotImplementedError(
        "0006 removes logins (password hashes) and cannot be reversed; restore from a backup."
    )
