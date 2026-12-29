import json


class BaseRepo:
    def open(self):
        return self

    def write_row(self, row):
        with open("rows") as fh:  # -> external
            fh.write(json.dumps(row))  # -> external


class OrderRepo(BaseRepo):
    def save_order(self, order):
        self.write_row({"n": order.first()})  # -> shop/storage/repo.py::BaseRepo.write_row, shop/cart.py::Cart.first

    def __enter__(self):
        return self.open()  # -> shop/storage/repo.py::BaseRepo.open


def open_repo() -> OrderRepo:
    return OrderRepo()  # -> shop/storage/repo.py::OrderRepo
