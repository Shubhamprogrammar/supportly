import uuid

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.commerce.models import Principal
from app.core.exceptions import PermissionDeniedError
from app.models.user import User, UserPreferences, UserProfile


class UserRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_by_id(self, user_id: uuid.UUID) -> User | None:
        return await self._session.get(User, user_id)

    async def get_for_principal(self, principal: Principal) -> User | None:
        return await self._session.scalar(
            select(User).where(
                User.store_id == principal.store_id, User.external_id == principal.customer_id
            )
        )

    async def get_or_create_for_principal(self, principal: Principal) -> User:
        """The shopper's row, created (with profile and preferences) on first sight.

        Concurrent first requests for the same shopper race on the unique constraint;
        the loser re-reads the winner's row.
        """
        user = await self.get_for_principal(principal)
        if user is None:
            try:
                async with self._session.begin_nested():
                    user = await self.add(
                        User(store_id=principal.store_id, external_id=principal.customer_id),
                        UserProfile(display_name=principal.display_name),
                        UserPreferences(),
                    )
            except IntegrityError:
                user = await self.get_for_principal(principal)
                if user is None:
                    raise
        if not user.is_active:
            raise PermissionDeniedError("This customer has been deactivated.")
        return user

    async def add(self, user: User, profile: UserProfile, preferences: UserPreferences) -> User:
        user.profile = profile
        user.preferences = preferences
        self._session.add(user)
        await self._session.flush()
        return user

    async def get_profile(self, user_id: uuid.UUID) -> UserProfile | None:
        return await self._session.scalar(select(UserProfile).where(UserProfile.user_id == user_id))

    async def get_preferences(self, user_id: uuid.UUID) -> UserPreferences | None:
        return await self._session.scalar(
            select(UserPreferences).where(UserPreferences.user_id == user_id)
        )
