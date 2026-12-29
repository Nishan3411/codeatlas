"""Shopping cart."""
from dataclasses import dataclass, field

from . import pricing
from .events import EventBus, publish


@dataclass
class Item:
    sku: str
    price: float

    def total(self):
        return pricing.with_tax(self.price)  # -> shop/pricing.py::with_tax


def subtotal(items):
    return sum(i.price for i in items)  # -> external


class Cart:
    bus = EventBus()  # -> shop/events.py::EventBus

    def __init__(self):
        self.items: list[Item] = []
        self.pricer = pricing.Pricer()  # -> shop/pricing.py::Pricer

    def add(self, sku, price):
        item = Item(sku, price)  # -> shop/cart.py::Item
        self.items.append(item)  # -> external
        self._changed()  # -> shop/cart.py::Cart._changed
        return item

    def _changed(self):
        self.bus.emit("changed")  # -> shop/events.py::EventBus.emit
        publish("cart")  # -> shop/events.py::publish

    def total(self):
        base = subtotal(self.items)  # -> shop/cart.py::subtotal
        return self.pricer.discount(base)  # -> shop/pricing.py::Pricer.discount

    def first(self):
        for item in self.items:
            return item.total()  # -> shop/cart.py::Item.total

    @classmethod
    def of(cls, *skus):
        cart = cls()  # -> shop/cart.py::Cart
        for sku in skus:
            cart.add(sku, 1.0)  # -> shop/cart.py::Cart.add
        return cart

    @staticmethod
    def subtotal(items):
        return len(items)  # -> external
