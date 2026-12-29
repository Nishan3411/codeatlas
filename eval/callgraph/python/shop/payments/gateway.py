from __future__ import annotations

from abc import ABC, abstractmethod

from ..pricing import with_tax as taxed
from ..storage.repo import OrderRepo, open_repo


class Gateway(ABC):
    @abstractmethod
    def send(self, amount): ...

    def pay(self, amount):
        return self.send(taxed(amount))  # -> shop/payments/gateway.py::Gateway.send | shop/payments/gateway.py::StripeGateway.send, shop/pricing.py::with_tax


class StripeGateway(Gateway):
    def send(self, amount):
        self.log(amount)  # -> shop/payments/gateway.py::StripeGateway.log
        return True

    def log(self, amount):
        print(amount)  # -> external


def charge(cart, gateway: Gateway | None = None):
    gateway = gateway or StripeGateway()  # -> shop/payments/gateway.py::StripeGateway
    repo: OrderRepo = open_repo()  # -> shop/storage/repo.py::open_repo
    ok = gateway.pay(cart.total())  # -> shop/payments/gateway.py::Gateway.pay, shop/cart.py::Cart.total
    repo.save_order(cart)  # -> shop/storage/repo.py::OrderRepo.save_order
    return ok
