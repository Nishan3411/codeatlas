import shop
import shop.pricing as prices
from shop import Cart, cart_subtotal
from shop.payments import charge as pay, refund


def subtotal(rows):
    return len(rows)  # -> external


def main(callback, charge):
    cart = Cart.of("a", "b")  # -> shop/cart.py::Cart.of
    subtotal([])  # -> tools/report.py::subtotal
    cart_subtotal(cart.items)  # -> shop/cart.py::subtotal
    Cart.subtotal([])  # -> shop/cart.py::Cart.subtotal
    charge(cart)  # -> none
    pay(cart)  # -> shop/payments/gateway.py::charge
    shop.charge(cart)  # -> shop/payments/gateway.py::charge
    refund(3)  # -> shop/payments/refunds.py::refund
    callback()  # -> none
    prices.StrictPricer().twice(2)  # -> shop/pricing.py::StrictPricer, shop/pricing.py::StrictPricer.twice
    handler = getattr(cart, "add")  # -> external
    handler("z", 1)  # -> shop/cart.py::Cart.add
    table = {"total": cart.total}
    table["total"]()  # -> shop/cart.py::Cart.total
    return [c.total() for c in [cart]]  # -> shop/cart.py::Cart.total


def unknown(thing, other):
    thing.save_order(1)  # -> shop/storage/repo.py::OrderRepo.save_order
    other.append(2)  # -> external
    with shop.payments.gateway.open_repo() as repo:  # -> shop/storage/repo.py::open_repo
        repo.save_order(3)  # -> shop/storage/repo.py::OrderRepo.save_order


if __name__ == "__main__":
    main(print, None)  # -> tools/report.py::main
